package service

import (
	"encoding/binary"
	"errors"
	"math"
	"os"

	"github.com/QuantumNous/new-api/dto"
)

const magi2MaxVideoBytes = 64 << 20

type mp4Box struct {
	typ     string
	payload []byte
}

func parseMP4Boxes(data []byte) ([]mp4Box, error) {
	boxes := make([]mp4Box, 0, 8)
	for offset := 0; offset < len(data); {
		if len(data)-offset < 8 {
			return nil, errors.New("truncated MP4 box header")
		}
		boxSize := uint64(binary.BigEndian.Uint32(data[offset : offset+4]))
		headerSize := uint64(8)
		if boxSize == 1 {
			if len(data)-offset < 16 {
				return nil, errors.New("truncated extended MP4 box header")
			}
			boxSize = binary.BigEndian.Uint64(data[offset+8 : offset+16])
			headerSize = 16
		} else if boxSize == 0 {
			boxSize = uint64(len(data) - offset)
		}
		remaining := uint64(len(data) - offset)
		if boxSize < headerSize || boxSize > remaining {
			return nil, errors.New("invalid MP4 box size")
		}
		end := offset + int(boxSize)
		boxes = append(boxes, mp4Box{
			typ:     string(data[offset+4 : offset+8]),
			payload: data[offset+int(headerSize) : end],
		})
		offset = end
	}
	return boxes, nil
}

func magi2VideoOutputMatches(data []byte, seconds, width, height int) bool {
	validSize := (width == 1920 && height == 1080) || (width == 1080 && height == 1920)
	if !validSize || !dto.Magi2DurationValid(seconds) || len(data) < 16 || len(data) > magi2MaxVideoBytes {
		return false
	}
	topLevel, err := parseMP4Boxes(data)
	if err != nil {
		return false
	}
	var hasFileType bool
	var hasMediaData bool
	var moov []byte
	for _, box := range topLevel {
		switch box.typ {
		case "ftyp":
			hasFileType = len(box.payload) >= 8
		case "mdat":
			hasMediaData = len(box.payload) > 0
		case "moov":
			moov = box.payload
		}
	}
	if !hasFileType || !hasMediaData || len(moov) == 0 {
		return false
	}
	movieBoxes, err := parseMP4Boxes(moov)
	if err != nil {
		return false
	}
	for _, movieBox := range movieBoxes {
		if movieBox.typ != "trak" {
			continue
		}
		trackBoxes, err := parseMP4Boxes(movieBox.payload)
		if err != nil {
			continue
		}
		var trackWidth, trackHeight int
		var videoHandler bool
		var hasH264Entry bool
		var duration float64
		for _, trackBox := range trackBoxes {
			switch trackBox.typ {
			case "tkhd":
				trackWidth, trackHeight = mp4TrackDimensions(trackBox.payload)
			case "mdia":
				mediaBoxes, parseErr := parseMP4Boxes(trackBox.payload)
				if parseErr != nil {
					continue
				}
				for _, mediaBox := range mediaBoxes {
					if mediaBox.typ == "hdlr" && len(mediaBox.payload) >= 12 {
						videoHandler = string(mediaBox.payload[8:12]) == "vide"
					}
					if mediaBox.typ == "mdhd" {
						duration = mp4MediaDuration(mediaBox.payload)
					}
					if mediaBox.typ == "minf" {
						mediaInfoBoxes, parseErr := parseMP4Boxes(mediaBox.payload)
						if parseErr != nil {
							continue
						}
						for _, mediaInfoBox := range mediaInfoBoxes {
							if mediaInfoBox.typ != "stbl" {
								continue
							}
							sampleTableBoxes, parseErr := parseMP4Boxes(mediaInfoBox.payload)
							if parseErr != nil {
								continue
							}
							for _, sampleTableBox := range sampleTableBoxes {
								if sampleTableBox.typ == "stsd" && hasMP4H264SampleEntry(sampleTableBox.payload) {
									hasH264Entry = true
								}
							}
						}
					}
				}
			}
		}
		if videoHandler && hasH264Entry && trackWidth == width && trackHeight == height &&
			duration >= float64(seconds)-0.1 && duration <= float64(seconds)+0.5 {
			return true
		}
	}
	return false
}

func hasMP4H264SampleEntry(payload []byte) bool {
	if len(payload) < 16 || binary.BigEndian.Uint32(payload[4:8]) == 0 {
		return false
	}
	entries, err := parseMP4Boxes(payload[8:])
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.typ == "avc1" || entry.typ == "avc3" {
			return true
		}
	}
	return false
}

func mp4TrackDimensions(payload []byte) (int, int) {
	if len(payload) < 4 {
		return 0, 0
	}
	offset := 76
	if payload[0] == 1 {
		offset = 88
	} else if payload[0] != 0 {
		return 0, 0
	}
	if len(payload) < offset+8 {
		return 0, 0
	}
	width := binary.BigEndian.Uint32(payload[offset:offset+4]) >> 16
	height := binary.BigEndian.Uint32(payload[offset+4:offset+8]) >> 16
	return int(width), int(height)
}

func mp4MediaDuration(payload []byte) float64 {
	if len(payload) < 4 {
		return 0
	}
	var timescale uint32
	var duration uint64
	switch payload[0] {
	case 0:
		if len(payload) < 20 {
			return 0
		}
		timescale = binary.BigEndian.Uint32(payload[12:16])
		duration = uint64(binary.BigEndian.Uint32(payload[16:20]))
	case 1:
		if len(payload) < 32 {
			return 0
		}
		timescale = binary.BigEndian.Uint32(payload[20:24])
		duration = binary.BigEndian.Uint64(payload[24:32])
	default:
		return 0
	}
	if timescale == 0 {
		return 0
	}
	seconds := float64(duration) / float64(timescale)
	if math.IsNaN(seconds) || math.IsInf(seconds, 0) {
		return 0
	}
	return seconds
}

func validateMagi2VideoFile(path string, seconds, width, height int) bool {
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || info.Size() < 16 || info.Size() > magi2MaxVideoBytes {
		return false
	}
	data, err := os.ReadFile(path)
	return err == nil && magi2VideoOutputMatches(data, seconds, width, height)
}
