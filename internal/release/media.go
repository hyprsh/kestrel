package release

import (
	"regexp"
	"strings"
)

// Media facts are not part of the *arr grammar: Radarr and Sonarr read the
// source and resolution into the quality and leave codec, HDR and audio to
// Custom Formats. Kestrel shows them on files and Releases, so this file reads
// them off the same release name with a few ordered patterns. A fact the name
// does not state stays empty; nothing is guessed.

// Video codec, HDR and audio labels as shown in the SPA.
const (
	VideoH264  = "H.264"
	VideoH265  = "H.265"
	VideoAV1   = "AV1"
	VideoVC1   = "VC-1"
	VideoMPEG2 = "MPEG-2"
	VideoVP9   = "VP9"
	VideoXviD  = "XviD"
	VideoDivX  = "DivX"
)

// left and right keep a token from matching inside a longer word.
const (
	mLeft  = `(?:^|[^a-z0-9])`
	mRight = `(?:[^a-z]|$)`
)

const (
	mbH265 uint16 = iota
	mbH264
	mbAV1
	mbVC1
	mbMPEG2
	mbVP9
	mbXviD
	mbDivX
	mbTrueHD
	mbDTS
	mbDDP
	mbDD
	mbAAC
	mbFLAC
	mbOpus
	mbMP3
	mbPCM
	mbAtmos
	mbDV
	mbHDR10
	mbHDR
	mbHLG
)

type mediaPattern struct {
	re    *regexp.Regexp
	label string
	bit   uint64
}

func makeMediaPattern(pat, label string, bit uint16) mediaPattern {
	return mediaPattern{
		re:    regexp.MustCompile(`(?i)` + mLeft + `(?:` + pat + `)` + mRight),
		label: label,
		bit:   1 << bit,
	}
}

var videoPatterns = []mediaPattern{
	makeMediaPattern(`x[ ._-]?265|h[ ._-]?265|hevc`, VideoH265, mbH265),
	makeMediaPattern(`x[ ._-]?264|h[ ._-]?264|avc(?:hd)?`, VideoH264, mbH264),
	makeMediaPattern(`av1`, VideoAV1, mbAV1),
	makeMediaPattern(`vc[ ._-]?1`, VideoVC1, mbVC1),
	makeMediaPattern(`mpeg[ ._-]?2`, VideoMPEG2, mbMPEG2),
	makeMediaPattern(`vp9`, VideoVP9, mbVP9),
	makeMediaPattern(`xvid`, VideoXviD, mbXviD),
	makeMediaPattern(`divx`, VideoDivX, mbDivX),
}

// audioPatterns are ordered most specific first; the first that matches wins.
var audioPatterns = []mediaPattern{
	makeMediaPattern(`truehd`, "TrueHD", mbTrueHD),
	makeMediaPattern(`dts[ ._-]?hd[ ._-]?(?:ma|master(?:[ ._-]?audio)?)`, "DTS-HD MA", mbDTS),
	makeMediaPattern(`dts[ ._-]?hd[ ._-]?(?:hra|hr)`, "DTS-HD HRA", mbDTS),
	makeMediaPattern(`dts[ ._:-]?x`, "DTS:X", mbDTS),
	makeMediaPattern(`dts[ ._-]?hd`, "DTS-HD", mbDTS),
	makeMediaPattern(`dts(?:[ ._-]?es)?`, "DTS", mbDTS),
	makeMediaPattern(`ddp|dd\+|e[ ._-]?ac[ ._-]?3|dolby[ ._-]?digital[ ._-]?plus`, "DDP", mbDDP),
	makeMediaPattern(`dd|ac[ ._-]?3|dolby[ ._-]?digital`, "DD", mbDD),
	makeMediaPattern(`(?:he[ ._-]?)?aac(?:[ ._-]?lc)?`, "AAC", mbAAC),
	makeMediaPattern(`flac`, "FLAC", mbFLAC),
	makeMediaPattern(`opus`, "Opus", mbOpus),
	makeMediaPattern(`mp3`, "MP3", mbMP3),
	makeMediaPattern(`l?pcm`, "PCM", mbPCM),
}

var (
	atmosRe   = regexp.MustCompile(`(?i)` + mLeft + `atmos` + mRight)
	hdrDVRe   = regexp.MustCompile(`(?i)` + mLeft + `(?:dv|dovi|dolby[ ._-]?vision)` + mRight)
	hdr10PlRe = regexp.MustCompile(`(?i)` + mLeft + `hdr10(?:\+|[ ._-]?plus)`)
	hdr10Re   = regexp.MustCompile(`(?i)` + mLeft + `hdr10` + mRight)
	hdrRe     = regexp.MustCompile(`(?i)` + mLeft + `hdr` + mRight)
	hlgRe     = regexp.MustCompile(`(?i)` + mLeft + `hlg` + mRight)

	mediaAC = buildASCIIAC([]acPair{
		{lit: "265", id: mbH265}, {lit: "hevc", id: mbH265},
		{lit: "264", id: mbH264}, {lit: "avc", id: mbH264},
		{lit: "av1", id: mbAV1},
		{lit: "vc", id: mbVC1},
		{lit: "mpeg", id: mbMPEG2},
		{lit: "vp9", id: mbVP9},
		{lit: "xvid", id: mbXviD},
		{lit: "divx", id: mbDivX},
		{lit: "truehd", id: mbTrueHD},
		{lit: "dts", id: mbDTS},
		{lit: "ddp", id: mbDDP}, {lit: "dd+", id: mbDDP}, {lit: "ac", id: mbDDP}, {lit: "dolby", id: mbDDP},
		{lit: "dd", id: mbDD}, {lit: "ac", id: mbDD}, {lit: "dolby", id: mbDD},
		{lit: "aac", id: mbAAC},
		{lit: "flac", id: mbFLAC},
		{lit: "opus", id: mbOpus},
		{lit: "mp3", id: mbMP3},
		{lit: "pcm", id: mbPCM},
		{lit: "atmos", id: mbAtmos},
		{lit: "dv", id: mbDV}, {lit: "dovi", id: mbDV}, {lit: "dolby", id: mbDV},
		{lit: "hdr10", id: mbHDR10},
		{lit: "hdr", id: mbHDR},
		{lit: "hlg", id: mbHLG},
	})

	channelLabels = [9][2]string{
		1: {"1.0", "1.1"},
		2: {"2.0", "2.1"},
		3: {"3.0", "3.1"},
		4: {"4.0", "4.1"},
		5: {"5.0", "5.1"},
		6: {"6.0", "6.1"},
		7: {"7.0", "7.1"},
		8: {"8.0", "8.1"},
	}
)

const (
	mbVideoMask = uint64(1<<mbH265 | 1<<mbH264 | 1<<mbAV1 | 1<<mbVC1 | 1<<mbMPEG2 | 1<<mbVP9 | 1<<mbXviD | 1<<mbDivX)
	mbAudioMask = uint64(1<<mbTrueHD | 1<<mbDTS | 1<<mbDDP | 1<<mbDD | 1<<mbAAC | 1<<mbFLAC | 1<<mbOpus | 1<<mbMP3 | 1<<mbPCM)
	mbHDRMask   = uint64(1<<mbDV | 1<<mbHDR10 | 1<<mbHDR | 1<<mbHLG)
)

func isASCIIAlnum(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
}

// findChannels matches (?i)(?:^|[^0-9a-z])([1-8])[. ]([01])(?:[^0-9a-z]|$) with zero allocations.
func findChannels(s string) string {
	n := len(s)
	for i := 0; i+2 < n; i++ {
		c0 := s[i]
		if c0 < '1' || c0 > '8' {
			continue
		}
		sep := s[i+1]
		if sep != '.' && sep != ' ' {
			continue
		}
		c2 := s[i+2]
		if c2 != '0' && c2 != '1' {
			continue
		}
		if i > 0 && isASCIIAlnum(s[i-1]) {
			continue
		}
		if i+3 < n && isASCIIAlnum(s[i+3]) {
			continue
		}
		return channelLabels[c0-'0'][c2-'0']
	}
	return ""
}

// ParseMedia reads the video codec, HDR format, audio codec and audio channel
// layout a release name states. Each result is "" when the name does not say.
// The audio codec carries Atmos where the name does ("TrueHD Atmos", "DDP
// Atmos"); channels are "2.0", "5.1", "7.1" and so on.
func ParseMedia(name string) (videoCodec, hdr, audioCodec, audioChannels string) {
	mask, _ := mediaAC.scanBitmask(name)

	if mask&mbVideoMask != 0 {
		for _, p := range videoPatterns {
			if mask&p.bit != 0 && p.re.MatchString(name) {
				videoCodec = p.label
				break
			}
		}
	}
	if mask&mbHDRMask != 0 {
		hdr = parseHDR(name, mask)
	}

	var audioEnd int
	if mask&mbAudioMask != 0 {
		for _, p := range audioPatterns {
			if mask&p.bit != 0 {
				if loc := p.re.FindStringIndex(name); loc != nil {
					audioCodec, audioEnd = p.label, loc[1]
					break
				}
			}
		}
	}
	atmos := mask&(1<<mbAtmos) != 0 && atmosRe.MatchString(name)
	switch {
	case audioCodec == "" && atmos:
		audioCodec = "Atmos"
	case atmos && (audioCodec == "TrueHD" || audioCodec == "DDP" || audioCodec == "DD"):
		audioCodec += " Atmos"
	}
	if audioCodec != "" {
		// Channels count only once an audio codec is named, and only after it
		// ("DDP5.1", "DD+.5.1", "TrueHD.Atmos.7.1"): a bare "5.1" anywhere
		// else in a name is as likely to be a version.
		start := max(audioEnd-1, 0)
		audioChannels = findChannels(name[start:])
	}
	return
}

func parseHDR(name string, mask uint64) string {
	dv := mask&(1<<mbDV) != 0 && hdrDVRe.MatchString(name)
	var base string
	switch {
	case mask&(1<<mbHDR10) != 0 && hdr10PlRe.MatchString(name):
		base = "HDR10+"
	case mask&(1<<mbHDR10) != 0 && hdr10Re.MatchString(name):
		base = "HDR10"
	case mask&(1<<mbHDR) != 0 && hdrRe.MatchString(name):
		base = "HDR"
	case mask&(1<<mbHLG) != 0 && hlgRe.MatchString(name):
		base = "HLG"
	}
	switch {
	case dv && base != "" && base != "HLG":
		return "Dolby Vision " + base
	case dv:
		return "Dolby Vision"
	}
	return base
}

// fillMedia sets the media facts of p from the name it was parsed from.
func fillMedia(p ParsedRelease, name string) ParsedRelease {
	p.VideoCodec, p.HDR, p.AudioCodec, p.AudioChannels = ParseMedia(strings.TrimSpace(name))
	return p
}
