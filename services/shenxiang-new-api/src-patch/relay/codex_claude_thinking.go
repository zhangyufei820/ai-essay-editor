package relay

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
)

const thinkingEnvelopePrefix = "sxct1."
const maxThinkingStateBytes = 1 << 20

// Position is the index among the provider's text and tool blocks. Keep each
// signed block intact, including empty thinking and encrypted redacted blocks.
type claudeSignedBlock struct {
	Position  int     `json:"position"`
	Thinking  *string `json:"thinking,omitempty"`
	Signature string  `json:"signature,omitempty"`
	Data      string  `json:"data,omitempty"`
}

func (b claudeSignedBlock) native() dto.ClaudeMediaMessage {
	if b.Data != "" {
		return dto.ClaudeMediaMessage{Type: "redacted_thinking", Data: b.Data}
	}
	return dto.ClaudeMediaMessage{Type: "thinking", Thinking: b.Thinking, Signature: b.Signature}
}

type claudeThinkingState struct {
	Blocks  []claudeSignedBlock `json:"blocks"`
	HasText bool                `json:"has_text,omitempty"`
}

// Partial streams never generate envelopes. The circuit limits memory retained
// for replay separately from the ordinary response stream.
type claudeThinkingCapture struct {
	state     claudeThinkingState
	position  int
	active    bool
	index     int
	thinking  strings.Builder
	signature strings.Builder
	size      int
	firstCall string
	unusable  bool
}

// Reserve space before copying any upstream delta into a builder.
func (s *claudeThinkingCapture) reserve(n int) bool {
	if n > maxThinkingStateBytes-s.size || len(s.state.Blocks) >= 128 {
		*s = claudeThinkingCapture{unusable: true}
		return false
	}
	s.size += n
	return true
}

func (s *claudeThinkingCapture) capture(e *dto.ClaudeResponse) {
	if s.unusable {
		return
	}
	switch e.Type {
	case "content_block_start":
		if e.ContentBlock == nil {
			return
		}
		b := e.ContentBlock
		if s.active {
			s.unusable = true
			return
		}
		switch b.Type {
		case "thinking":
			s.active = true
			s.index = e.GetIndex()
			s.thinking.Reset()
			s.signature.Reset()
			if b.Thinking != nil && s.reserve(len(*b.Thinking)) {
				s.thinking.WriteString(*b.Thinking)
			}
			if !s.unusable && s.reserve(len(b.Signature)) {
				s.signature.WriteString(b.Signature)
			}
		case "redacted_thinking":
			if b.Data == "" {
				s.unusable = true
				return
			}
			if s.reserve(len(b.Data)) {
				s.state.Blocks = append(s.state.Blocks, claudeSignedBlock{Position: s.position, Data: b.Data})
			}
		case "tool_use":
			if s.firstCall == "" {
				s.firstCall = b.Id
			}
			s.position++
		case "text":
			s.state.HasText = true
			s.position++
		}
	case "content_block_delta":
		if e.Delta == nil || !s.active || s.index != e.GetIndex() {
			return
		}
		switch e.Delta.Type {
		case "thinking_delta":
			if e.Delta.Thinking != nil && s.reserve(len(*e.Delta.Thinking)) {
				s.thinking.WriteString(*e.Delta.Thinking)
			}
		case "signature_delta":
			if s.reserve(len(e.Delta.Signature)) {
				s.signature.WriteString(e.Delta.Signature)
			}
		}
	case "content_block_stop":
		if s.active && s.index == e.GetIndex() {
			s.active = false
			if s.signature.Len() == 0 {
				s.unusable = true
				return
			}
			text := s.thinking.String()
			s.state.Blocks = append(s.state.Blocks, claudeSignedBlock{Position: s.position, Thinking: &text, Signature: s.signature.String()})
		}
	}
}

// One authenticated context per Responses user, model, selected channel and
// tool-call ID. Other providers' opaque reasoning cannot be replayed here.
func claudeStateCipher() (cipher.AEAD, error) {
	derive := hmac.New(sha256.New, []byte(common.CryptoSecret))
	derive.Write([]byte("new-api/codex-claude-thinking/v1"))
	block, err := aes.NewCipher(derive.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
func claudeStateContext(info *relaycommon.RelayInfo, callID string) []byte {
	return []byte(fmt.Sprintf("%d/%d/%s/%s", info.UserId, info.ChannelId, info.OriginModelName, callID))
}

func (s *claudeThinkingCapture) seal(info *relaycommon.RelayInfo) (string, error) {
	if s.unusable || s.active || s.firstCall == "" || len(s.state.Blocks) == 0 {
		return "", nil
	}
	b, err := json.Marshal(s.state)
	if err != nil {
		return "", err
	}
	if len(b) > maxThinkingStateBytes {
		return "", nil
	}
	gcm, err := claudeStateCipher()
	if err != nil {
		return "", err
	}
	return thinkingEnvelopePrefix + base64.RawURLEncoding.EncodeToString(gcm.Seal(nil, nil, b, claudeStateContext(info, s.firstCall))), nil
}

func openClaudeState(info *relaycommon.RelayInfo, callID, encoded string) *claudeThinkingState {
	raw, ok := strings.CutPrefix(encoded, thinkingEnvelopePrefix)
	if !ok || len(raw) > base64.RawURLEncoding.EncodedLen(maxThinkingStateBytes+28) {
		return nil
	}
	data, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return nil
	}
	gcm, err := claudeStateCipher()
	if err != nil || len(data) < gcm.Overhead() {
		return nil
	}
	b, err := gcm.Open(nil, nil, data, claudeStateContext(info, callID))
	if err != nil {
		return nil
	}
	var state claudeThinkingState
	if json.Unmarshal(b, &state) != nil || len(state.Blocks) == 0 {
		return nil
	}
	return &state
}

// The Chat converter would otherwise turn a Responses reasoning item into an
// empty user message. Extract only the opaque state and match it to the next
// tool call in the same assistant turn.
func claudeReasoningInput(req *dto.OpenAIResponsesRequest) (*dto.OpenAIResponsesRequest, map[string]string, error) {
	input := bytes.TrimSpace(req.Input)
	if len(input) == 0 || input[0] != '[' {
		return req, nil, nil
	}
	// Normal first turns need only the shared converter. Escaped JSON strings
	// still take the parsing path so escaped type values behave identically.
	if !bytes.Contains(input, []byte("reasoning")) && !bytes.Contains(input, []byte(`\u`)) {
		return req, nil, nil
	}
	var items []json.RawMessage
	if err := json.Unmarshal(input, &items); err != nil {
		return nil, nil, err
	}
	out := items[:0]
	stateByCall := make(map[string]string)
	pending := ""
	changed := false
	for _, raw := range items {
		var item struct {
			Type, Role, ID string
			CallID         string `json:"call_id"`
			Encrypted      string `json:"encrypted_content"`
		}
		if err := json.Unmarshal(raw, &item); err != nil {
			return nil, nil, err
		}
		switch item.Type {
		case "reasoning":
			changed = true
			pending = item.Encrypted
			continue
		case "function_call", "custom_tool_call":
			id := item.CallID
			if id == "" {
				id = item.ID
			}
			if id != "" && strings.HasPrefix(pending, thinkingEnvelopePrefix) {
				stateByCall[id] = pending
			}
			pending = ""
		default:
			if item.Role != "assistant" {
				pending = ""
			}
		}
		out = append(out, raw)
	}
	if !changed {
		return req, nil, nil
	}
	copied := *req
	var err error
	copied.Input, err = json.Marshal(out)
	return &copied, stateByCall, err
}

func restoreClaudeThinking(req *dto.ClaudeRequest, info *relaycommon.RelayInfo, states map[string]string) {
	// Only a tool-result continuation without replayable state needs thinking
	// disabled. A later ordinary user message can request thinking again.
	last := len(req.Messages) - 1
	for i := range req.Messages {
		if req.Messages[i].Role != "assistant" {
			continue
		}
		content, ok := req.Messages[i].Content.([]dto.ClaudeMediaMessage)
		if !ok {
			continue
		}
		callID := ""
		for _, b := range content {
			if b.Type == "tool_use" {
				callID = b.Id
				break
			}
		}
		if callID == "" {
			continue
		}
		state := openClaudeState(info, callID, states[callID])
		if state == nil {
			if i+1 == last && req.Messages[last].Role == "user" {
				parts, _ := req.Messages[last].Content.([]dto.ClaudeMediaMessage)
				if len(parts) > 0 && parts[0].Type == "tool_result" {
					req.Thinking = nil
					req.OutputConfig = nil
				}
			}
			continue
		}
		// The shared converter places "..." before a tool-only assistant turn.
		// The authenticated upstream state tells us when this is a placeholder.
		if !state.HasText && len(content) > 0 && content[0].Type == "text" && content[0].GetText() == "..." {
			content = content[1:]
		}
		restored := make([]dto.ClaudeMediaMessage, 0, len(content)+len(state.Blocks))
		at := 0
		for _, b := range state.Blocks {
			pos := min(max(at, b.Position), len(content))
			restored = append(restored, content[at:pos]...)
			restored = append(restored, b.native())
			at = pos
		}
		req.Messages[i].Content = append(restored, content[at:]...)
	}
}
