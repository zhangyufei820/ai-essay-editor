package service

import (
	"encoding/binary"
	"testing"

	"github.com/stretchr/testify/require"
)

func testMP4Box(name string, payload []byte) []byte {
	result := make([]byte, 8+len(payload))
	binary.BigEndian.PutUint32(result[:4], uint32(len(result)))
	copy(result[4:8], name)
	copy(result[8:], payload)
	return result
}

func TestMagi2VideoOutputMatchesOnlyVerified1080pFourSecondMP4(t *testing.T) {
	hdlr := make([]byte, 12)
	copy(hdlr[8:12], "vide")
	mdhd := make([]byte, 20)
	binary.BigEndian.PutUint32(mdhd[12:16], 1000)
	binary.BigEndian.PutUint32(mdhd[16:20], 4240)
	stsd := make([]byte, 8)
	binary.BigEndian.PutUint32(stsd[4:8], 1)
	stsd = append(stsd, testMP4Box("avc1", make([]byte, 78))...)
	sampleTable := testMP4Box("stsd", stsd)
	mediaInfo := testMP4Box("stbl", sampleTable)
	tkhd := make([]byte, 84)
	binary.BigEndian.PutUint32(tkhd[76:80], 1920<<16)
	binary.BigEndian.PutUint32(tkhd[80:84], 1080<<16)
	media := append(testMP4Box("hdlr", hdlr), testMP4Box("mdhd", mdhd)...)
	media = append(media, testMP4Box("minf", mediaInfo)...)
	track := append(testMP4Box("tkhd", tkhd), testMP4Box("mdia", media)...)
	brand := append([]byte("isom"), make([]byte, 4)...)
	file := append(testMP4Box("ftyp", brand), testMP4Box("mdat", []byte{1})...)
	file = append(file, testMP4Box("moov", testMP4Box("trak", track))...)

	require.True(t, magi2VideoOutputMatches(file))
	require.False(t, magi2VideoOutputMatches(file[:len(file)-1]))

	wrongSize := append([]byte(nil), file...)
	for offset := 0; offset+8 <= len(wrongSize); {
		size := int(binary.BigEndian.Uint32(wrongSize[offset : offset+4]))
		if string(wrongSize[offset+4:offset+8]) == "moov" {
			trackOffset := offset + 8 + 8 + 8 + 8 + 76
			binary.BigEndian.PutUint32(wrongSize[trackOffset:trackOffset+4], 1280<<16)
			break
		}
		offset += size
	}
	require.False(t, magi2VideoOutputMatches(wrongSize))
}
