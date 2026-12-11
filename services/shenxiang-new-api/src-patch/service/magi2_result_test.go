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

func magi2TestMP4(width, height, milliseconds uint32) []byte {
	hdlr := make([]byte, 12)
	copy(hdlr[8:12], "vide")
	mdhd := make([]byte, 20)
	binary.BigEndian.PutUint32(mdhd[12:16], 1000)
	binary.BigEndian.PutUint32(mdhd[16:20], milliseconds)
	stsd := make([]byte, 8)
	binary.BigEndian.PutUint32(stsd[4:8], 1)
	stsd = append(stsd, testMP4Box("avc1", make([]byte, 78))...)
	sampleTable := testMP4Box("stsd", stsd)
	mediaInfo := testMP4Box("stbl", sampleTable)
	tkhd := make([]byte, 84)
	binary.BigEndian.PutUint32(tkhd[76:80], width<<16)
	binary.BigEndian.PutUint32(tkhd[80:84], height<<16)
	media := append(testMP4Box("hdlr", hdlr), testMP4Box("mdhd", mdhd)...)
	media = append(media, testMP4Box("minf", mediaInfo)...)
	track := append(testMP4Box("tkhd", tkhd), testMP4Box("mdia", media)...)
	brand := append([]byte("isom"), make([]byte, 4)...)
	file := append(testMP4Box("ftyp", brand), testMP4Box("mdat", []byte{1})...)
	return append(file, testMP4Box("moov", testMP4Box("trak", track))...)
}

func TestMagi2VideoOutputMatchesRequestedDurationAndDimensions(t *testing.T) {
	landscape := magi2TestMP4(1920, 1080, 4240)
	portrait := magi2TestMP4(1080, 1920, 6160)
	require.True(t, magi2VideoOutputMatches(landscape, 4, 1920, 1080))
	require.True(t, magi2VideoOutputMatches(portrait, 6, 1080, 1920))
	require.False(t, magi2VideoOutputMatches(portrait, 4, 1080, 1920))
	require.False(t, magi2VideoOutputMatches(portrait, 6, 1920, 1080))
	require.False(t, magi2VideoOutputMatches(portrait[:len(portrait)-1], 6, 1080, 1920))
	require.False(t, magi2VideoOutputMatches(magi2TestMP4(1280, 720, 4240), 4, 1920, 1080))
}
