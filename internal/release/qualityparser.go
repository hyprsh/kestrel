package release

// Ported from Radarr v5.28.0.10274 (54cbbe05d976ac053744012f8b48d44e384e2d41):
// src/NzbDrone.Core/Parser/QualityParser.cs. Radarr is GPL-3.0, like Kestrel.

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/dlclark/regexp2"
)

var (
	sourceRegex = cix(`\b(?:
                                                            (?<bluray>M?Blu[-_. ]?Ray|HD[-_. ]?DVD|BD(?!$)|UHD2?BD|BDISO|BDMux|BD25|BD50|BR[-_. ]?DISK)|
                                                            (?<webdl>WEB[-_. ]?DL(?:mux)?|AmazonHD|AmazonSD|iTunesHD|MaxdomeHD|NetflixU?HD|WebHD|HBOMaxHD|DisneyHD|[. ]WEB[. ](?:[xh][ .]?26[45]|AVC|HEVC|DDP?5[. ]1)|[. ](?-i:WEB)$|(?:\d{3,4}0p)[-. ](?:Hybrid[-_. ]?)?WEB[-. ]|[-. ]WEB[-. ]\d{3,4}0p|\b\s\/\sWEB\s\/\s\b|(?:AMZN|NF|DP)[. -]WEB[. -](?!Rip))|
                                                            (?<webrip>WebRip|Web-Rip|WEBMux)|
                                                            (?<hdtv>HDTV)|
                                                            (?<bdrip>BDRip|BDLight|HD[-_. ]?DVDRip|UHDBDRip)|
                                                            (?<brrip>BRRip)|
                                                            (?<dvdr>\d?x?M?DVD-?[R59])|
                                                            (?<dvd>DVD(?!-R)|DVDRip|xvidvd)|
                                                            (?<dsr>WS[-_. ]DSR|DSR)|
                                                            (?<regional>R[0-9]{1}|REGIONAL)|
                                                            (?<scr>SCR|SCREENER|DVDSCR|DVDSCREENER)|
                                                            (?<ts>TS[-_. ]|TELESYNCH?|HD-TS|HDTS|PDVD|TSRip|HDTSRip)|
                                                            (?<tc>TC|TELECINE|HD-TC|HDTC)|
                                                            (?<cam>CAMRIP|(?:NEW)?CAM|HD-?CAM(?:Rip)?|HQCAM)|
                                                            (?<wp>WORKPRINT|WP)|
                                                            (?<pdtv>PDTV)|
                                                            (?<sdtv>SDTV)|
                                                            (?<tvrip>TVRip)
                                                            )(?:\b|$|[ .])`)

	rawHDRegex = ci(`\b(?<rawhd>RawHD|Raw[-_. ]HD)\b`).withGuard(func(s string) bool { return hasCI(s, "raw") })

	mpeg2Regex = cs(`\b(?<mpeg2>MPEG[-_. ]?2)\b`).withGuard(func(s string) bool { return strings.Contains(s, "MPEG") })

	brDiskRegex = ci(`^(?!.*\b((?<!HD[._ -]|HD)DVD|BDRip|720p|MKV|XviD|WMV|d3g|(BD)?REMUX|^(?=.*1080p)(?=.*HEVC)|[xh][-_. ]?26[45]|German.*[DM]L|((?<=\d{4}).*German.*([DM]L)?)(?=.*\b(AVC|HEVC|VC[-_. ]?1|MVC|MPEG[-_. ]?2)\b))\b)(((?=.*\b(Blu[-_. ]?ray|BD|HD[-_. ]?DVD)\b)(?=.*\b(AVC|HEVC|VC[-_. ]?1|MVC|MPEG[-_. ]?2|BDMV|ISO)\b))|^((?=.*\b(((?=.*\b((.*_)?COMPLETE.*|Dis[ck])\b)(?=.*(Blu[-_. ]?ray|HD[-_. ]?DVD)))|3D[-_. ]?BD|BR[-_. ]?DISK|Full[-_. ]?Blu[-_. ]?ray|^((?=.*((BD|UHD)[-_. ]?(25|50|66|100|ISO)))))))).*`).withGuard(maybeBRDisk)

	properRegex = ci(`\b(?<proper>proper)\b`).withGuard(func(s string) bool { return hasCI(s, "proper") })

	repackRegex = ci(`\b(?<repack>repack\d?|rerip\d?)\b`).withGuard(func(s string) bool { return hasAnyCI(s, "repack", "rerip") })

	versionRegex = ci(`\d[-._ ]?v(?<version>\d)[-._ ]|\[v(?<version>\d)\]|repack(?<version>\d)|rerip(?<version>\d)`).withGuard(hasVDigitOrRepack)

	realRegex = cs(`\b(?<real>REAL)\b`).withGuard(func(s string) bool { return strings.Contains(s, "REAL") })

	resolutionRegex = ci(`\b(?:(?<R360p>360p)|(?<R480p>480p|480i|640x480|848x480)|(?<R540p>540p)|(?<R576p>576p)|(?<R720p>720p|1280x720|960p)|(?<R1080p>1080p|1920x1080|1440p|FHD|1080i|4kto1080p)|(?<R2160p>2160p|3840x2160|4k[-_. ](?:UHD|HEVC|BD|H\.?265)|(?:UHD|HEVC|BD|H\.?265)[-_. ]4k))\b`)

	// Handle cases where no resolution is in the release name (assume if UHD then 4k) or resolution is non-standard
	alternativeResolutionRegex = ci(`\b(?<R2160p>UHD)\b|(?<R2160p>\[4K\])`).withGuard(func(s string) bool { return hasAnyCI(s, "uhd", "[4k]") })

	codecRegex = ci(`\b(?:(?<x264>x264)|(?<h264>h264)|(?<xvidhd>XvidHD)|(?<xvid>X-?vid)|(?<divx>divx))\b`).withGuard(func(s string) bool { return hasAnyCI(s, "264", "vid", "divx") })

	otherSourceRegex = ci(`(?<hdtv>HD[-_. ]TV)|(?<sdtv>SD[-_. ]TV)`).withGuard(func(s string) bool { return hasCI(s, "tv") })

	animeBlurayRegex = ci(`bd(?:720|1080|2160)|(?<=[-_. (\[])bd(?=[-_. )\]])`).withGuard(func(s string) bool { return hasCI(s, "bd") })
	animeWebDlRegex  = ci(`\[WEB\]|[\[\(]WEB[ .]`).withGuard(func(s string) bool { return hasCI(s, "web") })

	highDefPdtvRegex = ci(`hr[-_. ]ws`).withGuard(func(s string) bool { return hasCI(s, "hr") })

	remuxRegex       = ci(`(?:[_. \[]|\d{4}p-|\bHybrid-)(?<remux>(?:(BD|UHD)[-_. ]?)?Remux)\b|(?<remux>(?:(BD|UHD)[-_. ]?)?Remux[_. ]\d{4}p)`).withGuard(func(s string) bool { return hasCI(s, "remux") })
	germanRemuxRegex = ci(`((?<=\d{4}).*German.*([DM]L)?)(?=.*\b(AVC|HEVC|VC[_. -]?1|MVC|MPEG[_. -]?2))(?=.*Blu-?ray)`).withGuard(func(s string) bool { return hasCI(s, "german") && hasCI(s, "blu") })

	sourceRegexASCII = regexp.MustCompile(`(?i)\b(?:` +
		`(?P<bluray>M?Blu[-_. ]?Ray|HD[-_. ]?DVD|BD|UHD2?BD|BDISO|BDMux|BD25|BD50|BR[-_. ]?DISK)|` +
		`(?P<webdl>WEB[-_. ]?DL(?:mux)?|AmazonHD|AmazonSD|iTunesHD|MaxdomeHD|NetflixU?HD|WebHD|HBOMaxHD|DisneyHD|[. ]WEB[. ](?:[xh][ .]?26[45]|AVC|HEVC|DDP?5[. ]1)|[. ](?-i:WEB)$|(?:\d{3,4}0p)[-. ](?:Hybrid[-_. ]?)?WEB[-. ]|[-. ]WEB[-. ]\d{3,4}0p|\b\s/\sWEB\s/\s\b|(?:AMZN|NF|DP)[. -]WEB[. -])|` +
		`(?P<webrip>WebRip|Web-Rip|WEBMux)|` +
		`(?P<hdtv>HDTV)|` +
		`(?P<bdrip>BDRip|BDLight|HD[-_. ]?DVDRip|UHDBDRip)|` +
		`(?P<brrip>BRRip)|` +
		`(?P<dvdr>\d?x?M?DVD-?[R59])|` +
		`(?P<dvd>DVD|DVDRip|xvidvd)|` +
		`(?P<dsr>WS[-_. ]DSR|DSR)|` +
		`(?P<regional>R[0-9]|REGIONAL)|` +
		`(?P<scr>SCR|SCREENER|DVDSCR|DVDSCREENER)|` +
		`(?P<ts>TS[-_. ]|TELESYNCH?|HD-TS|HDTS|PDVD|TSRip|HDTSRip)|` +
		`(?P<tc>TC|TELECINE|HD-TC|HDTC)|` +
		`(?P<cam>CAMRIP|(?:NEW)?CAM|HD-?CAM(?:Rip)?|HQCAM)|` +
		`(?P<wp>WORKPRINT|WP)|` +
		`(?P<pdtv>PDTV)|` +
		`(?P<sdtv>SDTV)|` +
		`(?P<tvrip>TVRip)` +
		`)(?:\b|$|[ .])`)
)

type srcGroupTag uint8

const (
	srcNone srcGroupTag = iota
	srcBluray
	srcWebDL
	srcWebRip
	srcHDTV
	srcBDRip
	srcBRRip
	srcDVDR
	srcDVD
	srcDSR
	srcRegional
	srcSCR
	srcTS
	srcTC
	srcCAM
	srcWP
	srcPDTV
	srcSDTV
	srcTVRip
)

type srcGroupIdx struct {
	idx int
	tag srcGroupTag
}

var (
	radarrSrcGroupIdxs []srcGroupIdx
	radarrResGroupIdxs []resGroupIdx
	sonarrResGroupIdxs []resGroupIdx
)

type resGroupIdx struct {
	idx int
	res Resolution
}

func init() {
	for _, g := range []struct {
		name string
		tag  srcGroupTag
	}{
		{"bluray", srcBluray}, {"webdl", srcWebDL}, {"webrip", srcWebRip}, {"hdtv", srcHDTV},
		{"bdrip", srcBDRip}, {"brrip", srcBRRip}, {"dvdr", srcDVDR}, {"dvd", srcDVD},
		{"dsr", srcDSR}, {"regional", srcRegional}, {"scr", srcSCR}, {"ts", srcTS},
		{"tc", srcTC}, {"cam", srcCAM}, {"wp", srcWP}, {"pdtv", srcPDTV}, {"sdtv", srcSDTV}, {"tvrip", srcTVRip},
	} {
		if idx := sourceRegexASCII.SubexpIndex(g.name); idx > 0 {
			radarrSrcGroupIdxs = append(radarrSrcGroupIdxs, srcGroupIdx{idx: idx, tag: g.tag})
		}
	}
	if re2 := resolutionRegex.re2Regexp(); re2 != nil {
		for _, g := range resGroupOrder {
			if idx := re2.SubexpIndex(g.name); idx > 0 {
				radarrResGroupIdxs = append(radarrResGroupIdxs, resGroupIdx{idx: idx, res: g.res})
			}
		}
	}
	if re2 := resolutionRegexSeries.re2Regexp(); re2 != nil {
		for _, g := range resGroupOrder {
			if idx := re2.SubexpIndex(g.name); idx > 0 {
				sonarrResGroupIdxs = append(sonarrResGroupIdxs, resGroupIdx{idx: idx, res: g.res})
			}
		}
	}
}

func canUseRadarrSourceASCII(s string) bool {
	if !isPlainASCII(s) {
		return false
	}
	n := len(s)
	if n >= 2 && (s[n-2]|0x20) == 'b' && (s[n-1]|0x20) == 'd' {
		return false
	}
	if hasCI(s, "dvd-r") {
		return false
	}
	if hasCI(s, "web") && hasCI(s, "rip") && hasAnyCI(s, "amzn", "nf", "dp") {
		return false
	}
	return true
}

func matchLastRadarrSource(s string) srcGroupTag {
	if canUseRadarrSourceASCII(s) {
		all := sourceRegexASCII.FindAllStringSubmatchIndex(s, -1)
		if len(all) == 0 {
			return srcNone
		}
		last := all[len(all)-1]
		for _, g := range radarrSrcGroupIdxs {
			if last[2*g.idx] >= 0 {
				return g.tag
			}
		}
		return srcNone
	}
	var sourceMatch *regexp2.Match
	for _, m := range sourceRegex.matchAll(s) {
		sourceMatch = m
	}
	if sourceMatch == nil {
		return srcNone
	}
	for _, g := range []struct {
		name string
		tag  srcGroupTag
	}{
		{"bluray", srcBluray}, {"webdl", srcWebDL}, {"webrip", srcWebRip}, {"hdtv", srcHDTV},
		{"bdrip", srcBDRip}, {"brrip", srcBRRip}, {"dvdr", srcDVDR}, {"dvd", srcDVD},
		{"dsr", srcDSR}, {"regional", srcRegional}, {"scr", srcSCR}, {"ts", srcTS},
		{"tc", srcTC}, {"cam", srcCAM}, {"wp", srcWP}, {"pdtv", srcPDTV}, {"sdtv", srcSDTV}, {"tvrip", srcTVRip},
	} {
		if hasGroup(sourceMatch, g.name) {
			return g.tag
		}
	}
	return srcNone
}

func hasVDigitOrRepack(s string) bool {
	for i := 0; i+1 < len(s); i++ {
		if (s[i] == 'v' || s[i] == 'V') && s[i+1] >= '0' && s[i+1] <= '9' {
			return true
		}
	}
	return hasAnyCI(s, "repack", "rerip")
}

func maybeBRDisk(s string) bool {
	if !hasAnyCI(s, "blu", "bd", "hd", "br", "uhd", "complete", "disc", "disk") {
		return false
	}
	if isPlainASCII(s) {
		if hasASCIIWordCI(s, "x264") || hasASCIIWordCI(s, "x265") ||
			hasASCIIWordCI(s, "h264") || hasASCIIWordCI(s, "h265") ||
			hasASCIIWordCI(s, "remux") || hasASCIIWordCI(s, "bdremux") ||
			hasASCIIWordCI(s, "bdrip") || hasASCIIWordCI(s, "720p") ||
			hasASCIIWordCI(s, "mkv") || hasASCIIWordCI(s, "xvid") ||
			hasASCIIWordCI(s, "wmv") || hasASCIIWordCI(s, "d3g") {
			return false
		}
	}
	return true
}

// ParseQuality parses the quality of a release name, falling back to the file
// extension when the name says nothing.
func ParseQuality(name string) QualityModel {
	if strings.TrimSpace(name) == "" {
		return QualityModel{Quality: qUnknown, Revision: Revision{Version: 1}}
	}

	name = strings.TrimSpace(name)
	result := parseQualityName(name)

	// Based on extension
	if result.Quality == qUnknown && !containsInvalidPathChars(name) {
		result.Quality = qualityForExtension(pathExtension(name))
		result.SourceDetection = DetectedExtension
		result.ResolutionDetection = DetectedExtension
		result.ModifierDetection = DetectedExtension
	}

	return result
}

// containsInvalidPathChars mirrors Path.GetInvalidPathChars on Linux (NUL only).
func containsInvalidPathChars(s string) bool { return strings.ContainsRune(s, 0) }

// pathExtension mirrors System.IO.Path.GetExtension.
func pathExtension(path string) string {
	for i := len(path) - 1; i >= 0; i-- {
		switch path[i] {
		case '.':
			if i == len(path)-1 {
				return ""
			}
			return path[i:]
		case '/':
			return ""
		}
	}
	return ""
}

// lastDotExtension mirrors NzbDrone.Common's GetPathExtension.
func lastDotExtension(path string) string {
	idx := strings.LastIndex(path, ".")
	if idx == -1 || idx == len(path)-1 {
		return ""
	}
	return path[idx:]
}

func containsFold(s, sub string) bool {
	if isPlainASCII(sub) {
		low, _ := toLowerASCII(sub)
		return hasCI(s, low)
	}
	return strings.Contains(strings.ToLower(s), strings.ToLower(sub))
}

func parseQualityName(name string) QualityModel {
	normalizedName := strings.TrimSpace(strings.ReplaceAll(name, "_", " "))
	result := parseQualityModifiers(name, normalizedName)

	srcTag := matchLastRadarrSource(normalizedName)
	resolution := parseResolution(normalizedName)
	var (
		codecDone, remuxDone, brDiskDone bool
		codecVal                         *regexp2.Match
		remuxVal, brDiskVal              bool
	)
	getCodec := func() *regexp2.Match {
		if !codecDone {
			codecVal = codecRegex.match(normalizedName)
			codecDone = true
		}
		return codecVal
	}
	getRemux := func() bool {
		if !remuxDone {
			remuxVal = remuxRegex.isMatch(normalizedName) || germanRemuxRegex.isMatch(normalizedName)
			remuxDone = true
		}
		return remuxVal
	}
	getBRDisk := func() bool {
		if !brDiskDone {
			brDiskVal = brDiskRegex.isMatch(normalizedName)
			brDiskDone = true
		}
		return brDiskVal
	}

	if rawHDRegex.isMatch(normalizedName) && !getBRDisk() {
		result.SourceDetection = DetectedName
		result.ResolutionDetection = DetectedName
		result.Quality = qRAWHD
		return result
	}

	if resolution != ResolutionUnknown {
		result.ResolutionDetection = DetectedName
	}

	if srcTag != srcNone {
		result.SourceDetection = DetectedName

		switch srcTag {
		case srcBluray:
			if getBRDisk() {
				result.Quality = qBRDISK
				return result
			}

			if codec := getCodec(); hasGroup(codec, "xvid") || hasGroup(codec, "divx") {
				result.Quality = qBluray480p
				return result
			}

			switch resolution {
			case Res2160p:
				if getRemux() {
					result.Quality = qRemux2160p
				} else {
					result.Quality = qBluray2160p
				}
				return result
			case Res1080p:
				if getRemux() {
					result.Quality = qRemux1080p
				} else {
					result.Quality = qBluray1080p
				}
				return result
			case Res720p:
				result.Quality = qBluray720p
				return result
			case Res576p:
				result.Quality = qBluray576p
				return result
			case Res360p, Res480p, Res540p:
				result.Quality = qBluray480p
				return result
			}

			// Treat a remux without a source as 1080p, not 720p.
			// 720p remux should fallback as 720p BluRay
			if getRemux() && resolution != Res720p {
				result.Quality = qRemux1080p
				return result
			}

			result.Quality = qBluray720p
			return result

		case srcWebDL:
			switch resolution {
			case Res2160p:
				result.Quality = qWEBDL2160p
			case Res1080p:
				result.Quality = qWEBDL1080p
			case Res720p:
				result.Quality = qWEBDL720p
			default:
				if strings.Contains(name, "[WEBDL]") {
					result.Quality = qWEBDL720p
				} else {
					result.Quality = qWEBDL480p
				}
			}
			return result

		case srcWebRip:
			switch resolution {
			case Res2160p:
				result.Quality = qWEBRip2160p
			case Res1080p:
				result.Quality = qWEBRip1080p
			case Res720p:
				result.Quality = qWEBRip720p
			default:
				result.Quality = qWEBRip480p
			}
			return result

		case srcSCR:
			result.Quality = qDVDSCR
			return result

		case srcCAM:
			result.Quality = qCAM
			return result

		case srcTS:
			result.Quality = qTELESYNC
			result.Quality.Resolution = int(resolution)
			return result

		case srcTC:
			result.Quality = qTELECINE
			return result

		case srcWP:
			result.Quality = qWORKPRINT
			return result

		case srcRegional:
			result.Quality = qREGIONAL
			return result

		case srcHDTV:
			if mpeg2Regex.isMatch(normalizedName) {
				result.Quality = qRAWHD
				return result
			}

			switch resolution {
			case Res2160p:
				result.Quality = qHDTV2160p
			case Res1080p:
				result.Quality = qHDTV1080p
			case Res720p:
				result.Quality = qHDTV720p
			default:
				if strings.Contains(name, "[HDTV]") {
					result.Quality = qHDTV720p
				} else {
					result.Quality = qSDTV
				}
			}
			return result

		case srcBDRip, srcBRRip:
			switch resolution {
			case Res720p:
				result.Quality = qBluray720p
			case Res1080p:
				result.Quality = qBluray1080p
			case Res2160p:
				result.Quality = qBluray2160p
			case Res576p:
				result.Quality = qBluray576p
			default:
				result.Quality = qBluray480p
			}
			return result

		case srcDVDR:
			result.Quality = qDVDR
			return result

		case srcDVD:
			result.Quality = qDVD
			return result

		case srcPDTV, srcSDTV, srcDSR, srcTVRip:
			if resolution == Res1080p || containsFold(normalizedName, "1080p") {
				result.Quality = qHDTV1080p
				return result
			}

			if resolution == Res720p || containsFold(normalizedName, "720p") {
				result.Quality = qHDTV720p
				return result
			}

			if highDefPdtvRegex.isMatch(normalizedName) {
				result.ResolutionDetection = DetectedName
				result.Quality = qHDTV720p
				return result
			}

			result.Quality = qSDTV
			return result
		}
	}

	if srcTag == srcNone && getRemux() && resolution != ResolutionUnknown {
		result.SourceDetection = DetectedUnknown

		switch resolution {
		case Res480p:
			result.Quality = qBluray480p
			return result
		case Res720p:
			result.Quality = qBluray720p
			return result
		case Res2160p:
			result.Quality = qRemux2160p
			return result
		case Res1080p:
			result.Quality = qRemux1080p
			return result
		}
	}

	// Anime Bluray matching
	if animeBlurayRegex.isMatch(normalizedName) {
		result.SourceDetection = DetectedName

		if resolution == Res360p || resolution == Res480p || resolution == Res540p || resolution == Res576p ||
			containsFold(normalizedName, "480p") {
			result.ResolutionDetection = DetectedName
			result.Quality = qDVD
			return result
		}

		if resolution == Res1080p || containsFold(normalizedName, "1080p") {
			result.ResolutionDetection = DetectedName
			if getRemux() {
				result.Quality = qRemux1080p
			} else {
				result.Quality = qBluray1080p
			}
			return result
		}

		if resolution == Res2160p || containsFold(normalizedName, "2160p") {
			result.ResolutionDetection = DetectedName
			if getRemux() {
				result.Quality = qRemux2160p
			} else {
				result.Quality = qBluray2160p
			}
			return result
		}

		// Treat a remux without a source as 1080p, not 720p.
		// 720p remux should fallback as 720p BluRay
		if getRemux() && resolution != Res720p {
			result.Quality = qRemux1080p
			return result
		}

		result.Quality = qBluray720p
		return result
	}

	if animeWebDlRegex.isMatch(normalizedName) {
		result.SourceDetection = DetectedName

		if resolution == Res360p || resolution == Res480p || resolution == Res540p || resolution == Res576p ||
			containsFold(normalizedName, "480p") {
			result.ResolutionDetection = DetectedName
			result.Quality = qWEBDL480p
			return result
		}

		if resolution == Res1080p || containsFold(normalizedName, "1080p") {
			result.ResolutionDetection = DetectedName
			result.Quality = qWEBDL1080p
			return result
		}

		if resolution == Res2160p || containsFold(normalizedName, "2160p") {
			result.ResolutionDetection = DetectedName
			result.Quality = qWEBDL2160p
			return result
		}

		result.Quality = qWEBDL720p
		return result
	}

	if resolution != ResolutionUnknown {
		source := SourceUnknown
		modifier := ModifierNone

		if getRemux() {
			result.SourceDetection = DetectedName
			source = SourceBluray
			modifier = ModifierRemux
		} else if q := qualityForExtension(lastDotExtension(name)); q != qUnknown {
			result.SourceDetection = DetectedExtension
			source = q.Source
		}

		find := func(res int, unknown Quality) Quality {
			if source == SourceUnknown {
				return unknown
			}
			return radarrQualities.findBySourceAndResolution(source, res, modifier)
		}

		switch resolution {
		case Res2160p:
			result.ResolutionDetection = DetectedName
			result.Quality = find(2160, qHDTV2160p)
			return result
		case Res1080p:
			result.ResolutionDetection = DetectedName
			result.Quality = find(1080, qHDTV1080p)
			return result
		case Res720p:
			result.ResolutionDetection = DetectedName
			result.Quality = find(720, qHDTV720p)
			return result
		case Res360p, Res480p, Res540p, Res576p:
			result.ResolutionDetection = DetectedName
			result.Quality = find(480, qSDTV)
			return result
		}
	}

	if hasGroup(getCodec(), "x264") {
		result.Quality = qSDTV
		return result
	}

	if containsFold(normalizedName, "848x480") {
		result.ResolutionDetection = DetectedName

		if strings.Contains(normalizedName, "dvd") {
			result.SourceDetection = DetectedName
			result.Quality = qDVD
		} else if containsFold(normalizedName, "bluray") {
			result.SourceDetection = DetectedName
			result.Quality = qBluray480p
		} else {
			result.Quality = qSDTV
		}
		return result
	}

	if containsFold(normalizedName, "1280x720") {
		result.ResolutionDetection = DetectedName

		if containsFold(normalizedName, "bluray") {
			result.SourceDetection = DetectedName
			result.Quality = qBluray720p
		} else {
			result.Quality = qHDTV720p
		}
		return result
	}

	if containsFold(normalizedName, "1920x1080") {
		result.ResolutionDetection = DetectedName

		if containsFold(normalizedName, "bluray") {
			result.SourceDetection = DetectedName
			result.Quality = qBluray1080p
		} else {
			result.Quality = qHDTV1080p
		}
		return result
	}

	for _, c := range []struct {
		token string
		q     Quality
	}{{"bluray720p", qBluray720p}, {"bluray1080p", qBluray1080p}, {"bluray2160p", qBluray2160p}} {
		if containsFold(normalizedName, c.token) {
			result.SourceDetection = DetectedName
			result.ResolutionDetection = DetectedName
			result.Quality = c.q
			return result
		}
	}

	if q := otherSourceMatch(normalizedName); q != qUnknown {
		result.SourceDetection = DetectedName
		result.Quality = q
	}

	return result
}

var resGroupOrder = []struct {
	name string
	res  Resolution
}{
	{"R360p", Res360p}, {"R480p", Res480p}, {"R540p", Res540p},
	{"R576p", Res576p}, {"R720p", Res720p}, {"R1080p", Res1080p}, {"R2160p", Res2160p},
}

func parseResolutionWith(r *rx, idxs []resGroupIdx, name string) Resolution {
	if isPlainASCII(name) {
		if re2 := r.re2Regexp(); re2 != nil {
			if sub := re2.FindStringSubmatchIndex(name); sub != nil {
				for _, g := range idxs {
					if sub[2*g.idx] >= 0 {
						return g.res
					}
				}
			}
			if alternativeResolutionRegex.isMatch(name) {
				return Res2160p
			}
			return ResolutionUnknown
		}
	}
	match := r.match(name)
	alt := alternativeResolutionRegex.match(name)
	if match == nil && alt == nil {
		return ResolutionUnknown
	}
	for _, g := range resGroupOrder {
		if hasGroup(match, g.name) {
			return g.res
		}
	}
	if hasGroup(alt, "R2160p") {
		return Res2160p
	}
	return ResolutionUnknown
}

func parseResolution(name string) Resolution {
	return parseResolutionWith(resolutionRegex, radarrResGroupIdxs, name)
}

func otherSourceMatch(name string) Quality {
	match := otherSourceRegex.match(name)
	if match == nil {
		return qUnknown
	}
	if hasGroup(match, "sdtv") {
		return qSDTV
	}
	if hasGroup(match, "hdtv") {
		return qHDTV720p
	}
	return qUnknown
}

func parseQualityModifiers(name, normalizedName string) QualityModel {
	result := QualityModel{Quality: qUnknown, Revision: Revision{Version: 1}}

	version, versionOK := 0, false
	if m := versionRegex.match(normalizedName); m != nil {
		if v, ok := group(m, "version"); ok {
			version, _ = strconv.Atoi(v)
			versionOK = true
		}
	}
	if versionOK {
		result.Revision.Version = version
		result.RevisionDetection = DetectedName
	}

	if properRegex.isMatch(normalizedName) {
		result.Revision.Version = 2
		if versionOK {
			result.Revision.Version = version + 1
		}
		result.RevisionDetection = DetectedName
	}

	if repackRegex.isMatch(normalizedName) {
		result.Revision.Version = 2
		if versionOK {
			result.Revision.Version = version + 1
		}
		result.Revision.IsRepack = true
		result.RevisionDetection = DetectedName
	}

	if n := len(realRegex.matchAll(name)); n > 0 {
		result.Revision.Real = n
		result.RevisionDetection = DetectedName
	}

	return result
}
