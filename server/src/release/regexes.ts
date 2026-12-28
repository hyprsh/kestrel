// The regexes of Radarr's and Sonarr's parsers, ported. Their order is meaningful.
import type { Pattern } from "./rx.ts";

export const one = {
  alternativeResolutionRegex: {
    p: "\\b(?\u003cR2160p\u003eUHD)\\b|(?\u003cR2160p\u003e\\[4K\\])",
    i: true,
  },
  alternativeTitleRegex: {
    p: "[ ]+(?:AKA|\\/)[ ]+",
    i: true,
  },
  animeBlurayRegex: {
    p: "bd(?:720|1080|2160)|(?\u003c=[-_. (\\[])bd(?=[-_. )\\]])",
    i: true,
  },
  animeReleaseGroupRegex: {
    p: "^(?:\\[(?\u003csubgroup\u003e(?!\\s).+?(?\u003c!\\s))\\](?:_|-|\\s|\\.)?)",
    i: true,
  },
  animeWebDlRegex: {
    p: "\\[WEB\\]|[\\[\\(]WEB[ .]",
    i: true,
  },
  brDiskRegex: {
    p: "^(?!.*\\b((?\u003c!HD[._ -]|HD)DVD|BDRip|720p|MKV|XviD|WMV|d3g|(BD)?REMUX|^(?=.*1080p)(?=.*HEVC)|[xh][-_. ]?26[45]|German.*[DM]L|((?\u003c=\\d{4}).*German.*([DM]L)?)(?=.*\\b(AVC|HEVC|VC[-_. ]?1|MVC|MPEG[-_. ]?2)\\b))\\b)(((?=.*\\b(Blu[-_. ]?ray|BD|HD[-_. ]?DVD)\\b)(?=.*\\b(AVC|HEVC|VC[-_. ]?1|MVC|MPEG[-_. ]?2|BDMV|ISO)\\b))|^((?=.*\\b(((?=.*\\b((.*_)?COMPLETE.*|Dis[ck])\\b)(?=.*(Blu[-_. ]?ray|HD[-_. ]?DVD)))|3D[-_. ]?BD|BR[-_. ]?DISK|Full[-_. ]?Blu[-_. ]?ray|^((?=.*((BD|UHD)[-_. ]?(25|50|66|100|ISO)))))))).*",
    i: true,
  },
  bracketedAlternativeTitleRegex: {
    p: "(.*) \\([ ]*AKA[ ]+(.*)\\)",
    i: true,
  },
  caseSensitiveLanguageRegex: {
    p: "(?:(?i)(?\u003c!SUB[\\W|_|^]))(?:(?\u003cenglish\u003e\\bEN\\b)|\n                                                                                                          (?\u003clithuanian\u003e\\bLT\\b)|\n                                                                                                          (?\u003cczech\u003e\\bCZ\\b)|\n                                                                                                          (?\u003cpolish\u003e\\bPL\\b)|\n                                                                                                          (?\u003cbulgarian\u003e\\bBG\\b)|\n                                                                                                          (?\u003cslovak\u003e\\bSK\\b)|\n                                                                                                          (?\u003cgerman\u003e\\bDE\\b)|\n                                                                                                          (?\u003cspanish\u003e\\b(?\u003c!DTS[._ -])ES\\b))(?:(?i)(?![\\W|_|^]SUB))",
    x: true,
  },
  caseSensitiveLanguageRegexSeries: {
    p: "(?:(?i)(?\u003c!SUB[\\W|_|^]))(?:(?\u003clithuanian\u003e\\bLT\\b)|(?\u003cczech\u003e\\bCZ\\b)|(?\u003cpolish\u003e\\bPL\\b)|(?\u003cbulgarian\u003e\\bBG\\b)|(?\u003cslovak\u003e\\bSK\\b))(?:(?i)(?![\\W|_|^]SUB))",
  },
  cleanQualityBracketsRegex: {
    p: "\\[[a-z0-9 ._-]+\\]$",
    i: true,
  },
  cleanReleaseGroupRegex: {
    p: "(-(RP|1|NZBGeek|Obfuscated|Obfuscation|Scrambled|sample|Pre|postbot|xpost|Rakuv[a-z0-9]*|WhiteRev|BUYMORE|AsRequested|AlternativeToRequested|GEROV|Z0iDS3N|Chamele0n|4P|4Planet|AlteZachen|RePACKPOST))+$",
    i: true,
  },
  cleanReleaseGroupRegexSeries: {
    p: "^(.*?[-._ ](S\\d+E\\d+)[-._ ])|(-(RP|1|NZBGeek|Obfuscated|Scrambled|sample|Pre|postbot|xpost|Rakuv[a-z0-9]*|WhiteRev|BUYMORE|AsRequested|AlternativeToRequested|GEROV|Z0iDS3N|Chamele0n|4P|4Planet|AlteZachen|RePACKPOST))+$",
    i: true,
  },
  cleanSeriesTitleLangRegex: {
    p: ".*?[_. ](S\\d{2}(?:E\\d{2,4})*[_. ].*)",
    i: true,
  },
  cleanTorrentSuffixRegex: {
    p: "\\[(?:ettv|rartv|rarbg|cttv|publichd)\\]$",
    i: true,
  },
  codecRegex: {
    p: "\\b(?:(?\u003cx264\u003ex264)|(?\u003ch264\u003eh264)|(?\u003cxvidhd\u003eXvidHD)|(?\u003cxvid\u003eX-?vid)|(?\u003cdivx\u003edivx))\\b",
    i: true,
  },
  codecRegexSeries: {
    p: "\\b(?:(?\u003cx264\u003ex264)|(?\u003ch264\u003eh264)|(?\u003cxvidhd\u003eXvidHD)|(?\u003cxvid\u003eXvid)|(?\u003cdivx\u003edivx))\\b",
    i: true,
  },
  duplicateSpacesRegex: {
    p: "\\s{2,}",
  },
  exceptionReleaseGroupRegex: {
    p: "(?\u003c=[._ \\[])(?\u003creleasegroup\u003e(Silence|afm72|Panda|Ghost|MONOLITH|Tigole|Joy|ImE|UTR|t3nzin|Anime Time|Project Angel|Hakata Ramen|HONE|Vyndros|SEV|Garshasp|Kappa|Natty|RCVR|SAMPA|YOGI|r00t|EDGE2020|RZeroX|FreetheFish|Anna|Bandi|Qman|theincognito|HDO|DusIctv|DHD|CtrlHD|-ZR-|ADC|XZVN|RH|Kametsu|Garshasp)(?=\\]|\\)))",
    i: true,
  },
  exceptionReleaseGroupRegexExact: {
    p: "\\b(?\u003creleasegroup\u003eKRaLiMaRKo|E\\.N\\.D|D\\-Z0N3|Koten_Gars|BluDragon|ZØNEHD|Tigole|HQMUX|VARYG|YIFY|YTS(.(MX|LT|AG))?|TMd|Eml HDTeam|LMain|DarQ|BEN THE MEN)\\b",
    i: true,
  },
  exceptionReleaseGroupRegexExactSeries: {
    p: "(?\u003creleasegroup\u003e(?:D\\-Z0N3|Fight-BB|VARYG|E\\.N\\.D|KRaLiMaRKo|BluDragon|DarQ|KCRT|BEN[_. ]THE[_. ]MEN)\\b)",
    i: true,
  },
  exceptionReleaseGroupRegexSeries: {
    p: "(?\u003c=[._ \\[])(?\u003creleasegroup\u003e(Silence|afm72|Panda|Ghost|MONOLITH|Tigole|Joy|ImE|UTR|t3nzin|Anime Time|Project Angel|Hakata Ramen|HONE|Vyndros|SEV|Garshasp|Kappa|Natty|RCVR|SAMPA|YOGI|r00t|EDGE2020|RZeroX)(?=\\]|\\)))",
    i: true,
  },
  germanDualLanguageRegex: {
    p: "(?\u003c!WEB[-_. ]?)\\bDL\\b",
    i: true,
  },
  germanMultiLanguageRegex: {
    p: "\\bML\\b",
    i: true,
  },
  germanRemuxRegex: {
    p: "((?\u003c=\\d{4}).*German.*([DM]L)?)(?=.*\\b(AVC|HEVC|VC[_. -]?1|MVC|MPEG[_. -]?2))(?=.*Blu-?ray)",
    i: true,
  },
  hardcodedSubsRegex: {
    p: "\\b((?\u003chcsub\u003e(\\w+(?\u003c!SOFT|MULTI|HORRIBLE)SUBS?))|(?\u003chc\u003e(HC|SUBBED)))\\b",
    i: true,
    x: true,
  },
  highDefPdtvRegex: {
    p: "hr[-_. ]ws",
    i: true,
  },
  invalidReleaseGroupRegex: {
    p: "^([se]\\d+|[0-9a-f]{8})$",
    i: true,
  },
  languageRegex: {
    p: "(?:\\W|_|^)(?\u003cenglish\u003e\\beng\\b)|\n                                                                            (?\u003citalian\u003e\\b(?:ita|italian)\\b)|\n                                                                            (?\u003cgerman\u003e(?:swiss)?german\\b|videomann|ger[. ]dub|\\bger\\b)|\n                                                                            (?\u003cflemish\u003eflemish)|\n                                                                            (?\u003cbulgarian\u003ebgaudio)|\n                                                                            (?\u003cromanian\u003erodubbed)|\n                                                                            (?\u003cbrazilian\u003e\\b(dublado|pt-BR)\\b)|\n                                                                            (?\u003cgreek\u003egreek)|\n                                                                            (?\u003cfrench\u003e\\b(?:FR|VO|VF|VFF|VFQ|VFI|VF2|TRUEFRENCH|FRENCH|FRE|FRA)\\b)|\n                                                                            (?\u003crussian\u003e\\b(?:rus|ru)\\b)|\n                                                                            (?\u003chungarian\u003e\\b(?:HUNDUB|HUN)\\b)|\n                                                                            (?\u003chebrew\u003e\\b(?:HebDub|HebDubbed)\\b)|\n                                                                            (?\u003cpolish\u003e\\b(?:PL\\W?DUB|DUB\\W?PL|LEK\\W?PL|PL\\W?LEK)\\b)|\n                                                                            (?\u003cchinese\u003e\\[(?:CH[ST]|BIG5|GB)\\]|简|繁|字幕)|\n                                                                            (?\u003cukrainian\u003e(?:(?:\\dx)?UKR))|\n                                                                            (?\u003cspanish\u003e\\b(?:español|castellano)\\b)|\n                                                                            (?\u003ccatalan\u003e\\b(?:catalan?|catalán|català)\\b)|\n                                                                            (?\u003clatvian\u003e\\b(?:lat|lav|lv)\\b)|\n                                                                            (?\u003ctelugu\u003e\\btel\\b)|\n                                                                            (?\u003cvietnamese\u003e\\bVIE\\b)|\n                                                                            (?\u003cjapanese\u003e\\bJAP\\b)|\n                                                                            (?\u003ckorean\u003e\\bKOR\\b)|\n                                                                            (?\u003curdu\u003e\\burdu\\b)|\n                                                                            (?\u003cromansh\u003e\\b(?:romansh|rumantsch|romansch)\\b)|\n                                                                            (?\u003cmongolian\u003e\\b(?:mongolian|khalkha)\\b)|\n                                                                            (?\u003cgeorgian\u003e\\b(?:georgian|geo|ka|kat)\\b)|\n                                                                            (?\u003coriginal\u003e\\b(?:orig|original)\\b)",
    i: true,
    x: true,
  },
  languageRegexSeries: {
    p: "(?:\\W|_)(?\u003cenglish\u003e\\b(?:ing|eng)\\b)|(?\u003citalian\u003e\\b(?:ita|italian)\\b)|(?\u003cgerman\u003egerman\\b|videomann|ger[. ]dub)|(?\u003cflemish\u003eflemish)|(?\u003cgreek\u003egreek)|(?\u003cfrench\u003e(?:\\W|_)(?:FR|VF|VF2|VFF|VFI|VFQ|TRUEFRENCH|FRENCH)(?:\\W|_))|(?\u003crussian\u003e\\b(?:rus|ru)\\b)|(?\u003chungarian\u003e\\b(?:HUNDUB|HUN)\\b)|(?\u003chebrew\u003e\\bHebDub\\b)|(?\u003cpolish\u003e\\b(?:PL\\W?DUB|DUB\\W?PL|LEK\\W?PL|PL\\W?LEK)\\b)|(?\u003cchinese\u003e\\[(?:CH[ST]|BIG5|GB)\\]|简|繁|字幕)|(?\u003cbulgarian\u003e\\bbgaudio\\b)|(?\u003cspanish\u003e\\b(?:español|castellano|esp|spa(?!\\(Latino\\)))\\b)|(?\u003cukrainian\u003e\\b(?:\\dx?)?(?:ukr))|(?\u003cthai\u003e\\b(?:THAI)\\b)|(?\u003cromanian\u003e\\b(?:RoDubbed|ROMANIAN)\\b)|(?\u003ccatalan\u003e[-,. ]cat[. ](?:DD|subs)|\\b(?:catalan|catalán)\\b)|(?\u003clatvian\u003e\\b(?:lat|lav|lv)\\b)|(?\u003cturkish\u003e\\b(?:tur)\\b)|(?\u003coriginal\u003e\\b(?:orig|original)\\b)",
    i: true,
  },
  mpeg2Regex: {
    p: "\\b(?\u003cmpeg2\u003eMPEG[-_. ]?2)\\b",
  },
  multiPartRegex: {
    p: "(?:^|[-_. \\[(])(?:CD|Disc|Disk)[-_. ]?(?\u003cpart\u003e\\d{1,2})(?:$|[-_. \\])])",
    i: true,
  },
  multiRegex: {
    p: "[_. ](?\u003cmulti\u003emulti)[_. ]",
    i: true,
  },
  normalizeAlternativeTitleRegex: {
    p: "[ ]+(?:A\\.K\\.A\\.)[ ]+",
    i: true,
  },
  normalizeImdbRegex: {
    p: "^(\\d{1,10}|(tt)\\d{1,10})$",
  },
  normalizeRegex: {
    p: "((?:\\b|_)(?\u003c!^|[^a-zA-Z0-9_']\\w[^a-zA-Z0-9_'])([aà](?!$|[^a-zA-Z0-9_']\\w[^a-zA-Z0-9_'])|an|the|and|or|of)(?!$)(?:\\b|_))|\\W|_",
    i: true,
  },
  normalizeSeriesRegex: {
    p: "((?:\\b|_)(?\u003c!^)([aà](?!$)|an|the|and|or|of)(?!$)(?:\\b|_))|\\W|_",
    i: true,
  },
  otherSourceRegex: {
    p: "(?\u003chdtv\u003eHD[-_. ]TV)|(?\u003csdtv\u003eSD[-_. ]TV)",
    i: true,
  },
  partRegex: {
    p: "\\(\\d+\\)$",
  },
  percentRegex: {
    p: "(?\u003c=\\b\\d+)%",
  },
  properRegex: {
    p: "\\b(?\u003cproper\u003eproper)\\b",
    i: true,
  },
  punctuationRegex: {
    p: "[^\\w\\s]",
  },
  rawHDRegex: {
    p: "\\b(?\u003crawhd\u003eRawHD|Raw[-_. ]HD)\\b",
    i: true,
  },
  rawHDRegexSeries: {
    p: "\\b(?\u003crawhd\u003eRawHD|Raw[-_. ]HD)\\b",
    i: true,
  },
  realRegex: {
    p: "\\b(?\u003creal\u003eREAL)\\b",
  },
  releaseGroupRegex: {
    p: "-(?\u003creleasegroup\u003e[a-z0-9]+(?\u003cpart2\u003e-[a-z0-9]+)?(?!.+?(?:480p|576p|720p|1080p|2160p)))(?\u003c!(?:WEB-(DL|Rip)|Blu-Ray|480p|576p|720p|1080p|2160p|DTS-HD|DTS-X|DTS-MA|DTS-ES|-ES|-EN|-CAT|-ENG|-JAP|-GER|-FRA|-FRE|-ITA|-HDRip|\\d{1,2}-bit|[ ._]\\d{4}-\\d{2}|-\\d{2}|tmdb(id)?-(?\u003ctmdbid\u003e\\d+)|(?\u003cimdbid\u003ett\\d{7,8}))(?:\\k\u003cpart2\u003e)?)(?:\\b|[-._ ]|$)|[-._ ]\\[(?\u003creleasegroup\u003e[a-z0-9]+)\\]$",
    i: true,
  },
  releaseGroupRegexSeries: {
    p: "-(?\u003creleasegroup\u003e[a-z0-9]+(?\u003cpart2\u003e-[a-z0-9]+)?(?!.+?(?:480p|576p|720p|1080p|2160p)))(?\u003c!(?:WEB-DL|Blu-Ray|480p|576p|720p|1080p|2160p|DTS-HD|DTS-X|DTS-MA|DTS-ES|-ES|-EN|-CAT|[ ._]\\d{4}-\\d{2}|-\\d{2})(?:\\k\u003cpart2\u003e)?)(?:\\b|[-._ ]|$)|[-._ ]\\[(?\u003creleasegroup\u003e[a-z0-9]+)\\]$",
    i: true,
  },
  remuxRegex: {
    p: "(?:[_. \\[]|\\d{4}p-|\\bHybrid-)(?\u003cremux\u003e(?:(BD|UHD)[-_. ]?)?Remux)\\b|(?\u003cremux\u003e(?:(BD|UHD)[-_. ]?)?Remux[_. ]\\d{4}p)",
    i: true,
  },
  remuxRegexSeries: {
    p: "(?:[_. ]|\\d{4}p-|\\bHybrid-)(?\u003cremux\u003e(?:(BD|UHD)[-_. ]?)?Remux)\\b|(?\u003cremux\u003e(?:(BD|UHD)[-_. ]?)?Remux[_. ]\\d{4}p)",
    i: true,
  },
  repackRegex: {
    p: "\\b(?\u003crepack\u003erepack\\d?|rerip\\d?)\\b",
    i: true,
  },
  reportEditionRegex: {
    p: "^.+?\\(?\\b(?\u003cedition\u003e(((Recut.|Extended.|Ultimate.)?(Director.?s|Collector.?s|Theatrical|Ultimate|Extended|Despecialized|(Special|Rouge|Final|Assembly|Imperial|Diamond|Signature|Hunter|Rekall)(?=(.(Cut|Edition|Version)))|\\d{2,3}(th)?.Anniversary)(?:.(Cut|Edition|Version))?(.(Extended|Uncensored|Remastered|Unrated|Uncut|Open.?Matte|IMAX|Fan.?Edit))?|((Uncensored|Remastered|Unrated|Uncut|Open?.Matte|IMAX|Fan.?Edit|Restored|((2|3|4)in1))))))\\b\\)?",
    i: true,
  },
  reportImdbID: {
    p: "(?\u003cimdbid\u003ett\\d{7,8})",
    i: true,
  },
  reportTmdbID: {
    p: "tmdb(id)?-(?\u003ctmdbid\u003e\\d+)",
    i: true,
  },
  requestInfoRegex: {
    p: "^(?:\\[.+?\\])+",
  },
  resolutionRegex: {
    p: "\\b(?:(?\u003cR360p\u003e360p)|(?\u003cR480p\u003e480p|480i|640x480|848x480)|(?\u003cR540p\u003e540p)|(?\u003cR576p\u003e576p)|(?\u003cR720p\u003e720p|1280x720|960p)|(?\u003cR1080p\u003e1080p|1920x1080|1440p|FHD|1080i|4kto1080p)|(?\u003cR2160p\u003e2160p|3840x2160|4k[-_. ](?:UHD|HEVC|BD|H\\.?265)|(?:UHD|HEVC|BD|H\\.?265)[-_. ]4k))\\b",
    i: true,
  },
  resolutionRegexSeries: {
    p: "\\b(?:(?\u003cR360p\u003e360p)|(?\u003cR480p\u003e480p|480i|640x480|848x480)|(?\u003cR540p\u003e540p)|(?\u003cR576p\u003e576p)|(?\u003cR720p\u003e720p|1280x720|960p)|(?\u003cR1080p\u003e1080p|1920x1080|1440p|FHD|1080i|4kto1080p)|(?\u003cR2160p\u003e2160p|3840x2160|4k[-_. ](?:UHD|HEVC|BD|H265)|(?:UHD|HEVC|BD|H265)[-_. ]4k))\\b",
    i: true,
  },
  reversedTitleRegex: {
    p: "(?:^|[-._ ])(p027|p0801)[-._ ]",
  },
  reversedTitleRegexSeries: {
    p: "(?:^|[-._ ])(p027|p0801|\\d{2,3}E\\d{2}S)[-._ ]",
  },
  seasonFolderRegex: {
    p: "^(?:S|Season|Saison|Series|Stagione)[-_. ]*(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,4}(?!\\d+))(?:[_. ]+(?!\\d+)|$)",
    i: true,
  },
  simpleEpisodeNumberRegex: {
    p: "^[ex]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,3}(?!\\d+))(?:[ex-](?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,3}(?!\\d+)))?(?:[_. ](?!\\d+)(?\u003cremaining\u003e.+)|$)",
    i: true,
  },
  simpleReleaseTitleRegex: {
    p: "\\s*(?:[\u003c\u003e?*|])",
    i: true,
  },
  simpleTitleRegex: {
    p: "(?:(480|540|576|720|1080|2160)[ip]|[xh][\\W_]?26[45]|DD\\W?5\\W1|[\u003c\u003e?*]|848x480|1280x720|1920x1080|3840x2160|4096x2160|(8|10)b(it)?|10-bit)\\s*?(?![a-b0-9])",
    i: true,
  },
  simpleTitleRegexSeries: {
    p: "(?:(480|540|576|720|1080|2160)[ip]|[xh][\\W_]?26[45]|DD\\W?5\\W1|[\u003c\u003e?*]|848x480|1280x720|1920x1080|3840x2160|4096x2160|(?\u003c![a-f0-9])(8|10)(b(?![a-z0-9])|bit)|10-bit)\\s*?",
    i: true,
  },
  sixDigitAirDateRegex: {
    p: "(?\u003c=[_.-])(?\u003cairdate\u003e(?\u003c!\\d)(?\u003cairyear\u003e[1-9]\\d{1})(?\u003cairmonth\u003e[0-1][0-9])(?\u003cairday\u003e[0-3][0-9]))(?=[_.-])",
    i: true,
  },
  sourceRegex: {
    p: "\\b(?:\n                                                            (?\u003cbluray\u003eM?Blu[-_. ]?Ray|HD[-_. ]?DVD|BD(?!$)|UHD2?BD|BDISO|BDMux|BD25|BD50|BR[-_. ]?DISK)|\n                                                            (?\u003cwebdl\u003eWEB[-_. ]?DL(?:mux)?|AmazonHD|AmazonSD|iTunesHD|MaxdomeHD|NetflixU?HD|WebHD|HBOMaxHD|DisneyHD|[. ]WEB[. ](?:[xh][ .]?26[45]|AVC|HEVC|DDP?5[. ]1)|[. ](?-i:WEB)$|(?:\\d{3,4}0p)[-. ](?:Hybrid[-_. ]?)?WEB[-. ]|[-. ]WEB[-. ]\\d{3,4}0p|\\b\\s\\/\\sWEB\\s\\/\\s\\b|(?:AMZN|NF|DP)[. -]WEB[. -](?!Rip))|\n                                                            (?\u003cwebrip\u003eWebRip|Web-Rip|WEBMux)|\n                                                            (?\u003chdtv\u003eHDTV)|\n                                                            (?\u003cbdrip\u003eBDRip|BDLight|HD[-_. ]?DVDRip|UHDBDRip)|\n                                                            (?\u003cbrrip\u003eBRRip)|\n                                                            (?\u003cdvdr\u003e\\d?x?M?DVD-?[R59])|\n                                                            (?\u003cdvd\u003eDVD(?!-R)|DVDRip|xvidvd)|\n                                                            (?\u003cdsr\u003eWS[-_. ]DSR|DSR)|\n                                                            (?\u003cregional\u003eR[0-9]{1}|REGIONAL)|\n                                                            (?\u003cscr\u003eSCR|SCREENER|DVDSCR|DVDSCREENER)|\n                                                            (?\u003cts\u003eTS[-_. ]|TELESYNCH?|HD-TS|HDTS|PDVD|TSRip|HDTSRip)|\n                                                            (?\u003ctc\u003eTC|TELECINE|HD-TC|HDTC)|\n                                                            (?\u003ccam\u003eCAMRIP|(?:NEW)?CAM|HD-?CAM(?:Rip)?|HQCAM)|\n                                                            (?\u003cwp\u003eWORKPRINT|WP)|\n                                                            (?\u003cpdtv\u003ePDTV)|\n                                                            (?\u003csdtv\u003eSDTV)|\n                                                            (?\u003ctvrip\u003eTVRip)\n                                                            )(?:\\b|$|[ .])",
    i: true,
    x: true,
  },
  sourceRegexSeries: {
    p: "\\b(?:\n                                                                (?\u003cbluray\u003eBluRay|Blu-Ray|HD-?DVD|BDMux|BD(?!$))|\n                                                                (?\u003cwebdl\u003eWEB[-_. ]DL(?:mux)?|WEBDL|AmazonHD|AmazonSD|iTunesHD|MaxdomeHD|NetflixU?HD|WebHD|HBOMaxHD|DisneyHD|[. ]WEB[. ](?:[xh][ .]?26[45]|AVC|HEVC|DDP?5[. ]1)|[. ](?-i:WEB)$|(?:720|1080|2160)p[-. ]WEB[-. ]|[-. ]WEB[-. ](?:720|1080|2160)p|\\b\\s\\/\\sWEB\\s\\/\\s\\b|(?:AMZN|NF|DP)[. -]WEB[. -](?!Rip))|\n                                                                (?\u003cwebrip\u003eWebRip|Web-Rip|WEBMux)|\n                                                                (?\u003chdtv\u003eHDTV)|\n                                                                (?\u003cbdrip\u003eBDRip|BDLight)|\n                                                                (?\u003cbrrip\u003eBRRip)|\n                                                                (?\u003cdvd\u003eDVD|DVDRip|NTSC|PAL|xvidvd)|\n                                                                (?\u003cdsr\u003eWS[-_. ]DSR|DSR)|\n                                                                (?\u003cpdtv\u003ePDTV)|\n                                                                (?\u003csdtv\u003eSDTV)|\n                                                                (?\u003ctvrip\u003eTVRip)\n                                                                )(?:\\b|$|[ .])",
    i: true,
    x: true,
  },
  specialEpisodeWordRegex: {
    p: "\\b(part|special|edition|christmas)\\b\\s?",
    i: true,
  },
  titleComponentsRegex: {
    p: "^(?:(?\u003ctitle\u003e.+?) \\((?\u003ctitle\u003e.+?)\\)|(?\u003ctitle\u003e.+?) \\| (?\u003ctitle\u003e.+?)|(?\u003ctitle\u003e.+?) AKA (?\u003ctitle\u003e.+?))$",
    i: true,
  },
  versionRegex: {
    p: "\\d[-._ ]?v(?\u003cversion\u003e\\d)[-._ ]|\\[v(?\u003cversion\u003e\\d)\\]|repack(?\u003cversion\u003e\\d)|rerip(?\u003cversion\u003e\\d)",
    i: true,
  },
  versionRegexSeries: {
    p: "\\d[-._ ]?v(?\u003cversion\u003e\\d)[-._ ]|\\[v(?\u003cversion\u003e\\d)\\]|repack(?\u003cversion\u003e\\d)|rerip(?\u003cversion\u003e\\d)|(?:480|576|720|1080|2160)p[._ ]v(?\u003cversion\u003e\\d)",
    i: true,
  },
  websitePostfixRegex: {
    p: "(?:\\[\\s*)?(?:www\\.)?[-a-z0-9-]{1,256}\\.(?:xn--[a-z0-9-]{4,}|[a-z]{2,6})\\b(?:\\s*\\])$",
    i: true,
  },
  websitePrefixRegex: {
    p: "^(?:(?:\\[|\\()\\s*)?(?:www\\.)?[-a-z0-9-]{1,256}\\.(?\u003c!Naruto-Kun\\.)(?:[a-z]{2,6}\\.[a-z]{2,6}|xn--[a-z0-9-]{4,}|[a-z]{2,})\\b(?:\\s*(?:\\]|\\))|[ -]{2,})[ -]*",
    i: true,
  },
  yearInTitleRegex: {
    p: "^(?\u003ctitle\u003e.+?)[-_. ]+?[\\(\\[]?(?\u003cyear\u003e\\d{4})[\\]\\)]?",
    i: true,
  },
} satisfies Record<string, Pattern>;

export const lists = {
  preSubstitutions: [
    {
      p: "\\.E(\\d{2,4})\\.\\d{6}\\.(.*-NEXT)$",
      repl: ".S01E$1.$2",
    },
    {
      p: "^\\[(?:(?\u003csubgroup\u003e[^\\]]+?)(?:[\\u4E00-\\u9FCC]+)?)\\]\\[(?\u003ctitle\u003e[^\\]]+?)(?:\\s(?\u003cchinesetitle\u003e[\\u4E00-\\u9FCC][^\\]]*?))\\]\\[(?:(?:[\\u4E00-\\u9FCC]+?)?(?\u003cepisode\u003e\\d{1,4})(?:[\\u4E00-\\u9FCC]+?)?)\\]",
      repl: "[${subgroup}] ${title} - ${episode} - ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]*?(?:LoliHouse|ZERO|Lilith-Raws|Skymoon-Raws|orion origin)[^\\]]*?)\\](?\u003ctitle\u003e[^\\[\\]]+?)(?: - (?\u003cepisode\u003e[0-9-]+)\\s*|\\[第?(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?)话?(?:END|完)?\\])\\[",
      repl: "[${subgroup}][${title}][${episode}][",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s?★[^\\[ -]+\\s?)?\\[?(?:(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:\\]\\[|\\s*[_/·]\\s*)){0,2}(?\u003ctitle\u003e[^\\[\\]]+?)(?:\\s(?:S?(?\u003c!\\d+)((0)(?\u003cseason\u003e\\d)|(?\u003cseason\u003e[1-9]\\d))(?!\\d+)))\\]?(?:\\[\\d{4}\\])?\\[第?(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?)(?:话|集)?(?: ?END|完| ?Fin)?\\]",
      repl: "[${subgroup}] ${title} S${season} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\]\\[(?\u003cchinesetitle\u003e(?\u003c![^a-zA-Z0-9])[^a-zA-Z0-9]+)(?\u003ctitle\u003e[^\\]]+?)\\](?:\\[\\d{4}\\])?\\[第?(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?)(?:话|集)?(?: ?END|完| ?Fin)?\\]",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s?★[^\\[ -]+\\s?)?\\[?(?:(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:\\]\\[|\\s*[_/·]\\s*)){0,2}(?\u003ctitle\u003e[^\\[\\]]+?)\\]?(?:\\[\\d{4}\\])?\\[第?(?\u003cepisode\u003e[0-9]{1,4}(?:-[0-9]{1,4})?)(?:话|集)?(?: ?END|完| ?Fin)?\\]",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s)(?:(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:\\s/\\s))(?\u003ctitle\u003e[^\\[\\]]+?)(?:\\s(?:S?(?\u003c!\\d+)((0)(?\u003cseason\u003e\\d)|(?\u003cseason\u003e[1-9]\\d))(?!\\d+)))(?:[- ]+)(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?)话?(?:END|完)?",
      repl: "[${subgroup}] ${title} S${season} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s)(?:(?\u003ctitle\u003e[^\\]]+?)(?:\\s/\\s))(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:[- ]+)(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?(?![a-z]))话?(?:END|完)?",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s)(?:(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:\\s/\\s))(?\u003ctitle\u003e[^\\]]+?)(?:[- ]+)(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?(?![a-z]))话?(?:END|完)?",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:(?\u003cchinesubgroup\u003e\\[(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*\\])+)\\[(?\u003ctitle\u003e[^\\]]+?)\\](?\u003cjunk\u003e\\[[^\\]]+\\])*\\[(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?)( END| Fin)?\\]",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^\\[(?\u003csubgroup\u003e[^\\]]+)\\](?:\\s)(?:(?\u003cchinesetitle\u003e(?=[^\\]]*?[\\u4E00-\\u9FCC])[^\\]]*?)(?:\\s\\|\\s))(?\u003ctitle\u003e[^\\]]+?)(?:[- ]+)(?\u003cepisode\u003e[0-9]+(?:-[0-9]+)?(?![a-z]))话?(?:END|完)?",
      repl: "[${subgroup}] ${title} - ${episode} ",
    },
    {
      p: "^(?\u003ctitle\u003e.+?(?=[ ._-]\\()).+?\\((?\u003cyear\u003e\\d{4})\\/(?\u003cinfo\u003eS[^\\/]+)",
      repl: "${title} (${year}) - ${info} ",
    },
  ],
  rejectHashedReleasesRegex: [
    {
      p: "^[0-9a-zA-Z]{32}",
    },
    {
      p: "^[a-z0-9]{24}$",
    },
    {
      p: "^[A-Z]{11}\\d{3}$",
    },
    {
      p: "^[a-z]{12}\\d{3}$",
    },
    {
      p: "^Backup_\\d{5,}S\\d{2}-\\d{2}$",
    },
    {
      p: "^123$",
    },
    {
      p: "^abc$",
      i: true,
    },
    {
      p: "^abc[-_. ]xyz",
      i: true,
    },
    {
      p: "^b00bs$",
      i: true,
    },
  ],
  rejectHashedReleasesRegexSeries: [
    {
      p: "^[0-9a-zA-Z]{32}",
    },
    {
      p: "^[a-z0-9]{24}$",
    },
    {
      p: "^[A-Z]{11}\\d{3}$",
    },
    {
      p: "^[a-z]{12}\\d{3}$",
    },
    {
      p: "^Backup_\\d{5,}S\\d{2}-\\d{2}$",
    },
    {
      p: "^123$",
    },
    {
      p: "^abc$",
      i: true,
    },
    {
      p: "^abc[-_. ]xyz",
      i: true,
    },
    {
      p: "^b00bs$",
      i: true,
    },
    {
      p: "^\\d{6}_\\d{2}$",
    },
    {
      p: "^[0-9a-zA-Z]{30}",
    },
    {
      p: "^[0-9a-zA-Z]{26}",
    },
    {
      p: "^[0-9a-zA-Z]{39}",
    },
    {
      p: "^[0-9a-zA-Z]{24}",
    },
  ],
  reportMovieTitleFolderRegex: [
    {
      p: "^(?:(?:[-_\\W](?\u003c![)!]))*(?\u003cyear\u003e(19|20)\\d{2}(?!p|i|\\d+|\\W\\d+)))+(\\W+|_|$)(?\u003ctitle\u003e.+?)?$",
    },
  ],
  reportMovieTitleRegex: [
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e(?![(\\[]).+?)?(?:(?:[-_\\W](?\u003c![)\\[!]))*(?\u003cyear\u003e(1(8|9)|20)\\d{2}(?!p|i|x|\\d+|\\]|\\W\\d+)))+.*?(?\u003chash\u003e\\[\\w{8}\\])?(?:$|\\.)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e(?![(\\[]).+?)((v)(?:\\d{1,2})(?:([-_. ])))(\\[.*)?(?:[\\[(][^])])?.*?(?\u003chash\u003e\\[\\w{8}\\])(?:$|\\.)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e(?![(\\[]).+?)(\\[.*).*?(?\u003chash\u003e\\[\\w{8}\\])(?:$|\\.)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e(?![(\\[]).+)(?:[\\[(][^])]).*?(?\u003chash\u003e\\[\\w{8}\\])(?:$|\\.)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e(?![(\\[]).+?)((\\W|_))(\\(?\\b(?\u003cedition\u003e(((Recut.|Extended.|Ultimate.)?(Director.?s|Collector.?s|Theatrical|Ultimate|Extended|Despecialized|(Special|Rouge|Final|Assembly|Imperial|Diamond|Signature|Hunter|Rekall)(?=(.(Cut|Edition|Version)))|\\d{2,3}(th)?.Anniversary)(?:.(Cut|Edition|Version))?(.(Extended|Uncensored|Remastered|Unrated|Uncut|Open.?Matte|IMAX|Fan.?Edit))?|((Uncensored|Remastered|Unrated|Uncut|Open?.Matte|IMAX|Fan.?Edit|Restored|((2|3|4)in1))))))\\b\\)?.{1,3})?(?:(?\u003c!(19|20)\\d{2}.*?)(?\u003c!(?:Good|The)[_ .-])(German|TrueFrench))(.+?)(?=((19|20)\\d{2}|$))(?\u003cyear\u003e(19|20)\\d{2}(?!p|i|\\d+|\\]|\\W\\d+))?(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e(?![(\\[]).+?)?(?:(?:[-_\\W](?\u003c![)\\[!]))*\\(?\\b(?\u003cedition\u003e(((Recut.|Extended.|Ultimate.)?(Director.?s|Collector.?s|Theatrical|Ultimate|Extended|Despecialized|(Special|Rouge|Final|Assembly|Imperial|Diamond|Signature|Hunter|Rekall)(?=(.(Cut|Edition|Version)))|\\d{2,3}(th)?.Anniversary)(?:.(Cut|Edition|Version))?(.(Extended|Uncensored|Remastered|Unrated|Uncut|Open.?Matte|IMAX|Fan.?Edit))?|((Uncensored|Remastered|Unrated|Uncut|Open?.Matte|IMAX|Fan.?Edit|Restored|((2|3|4)in1))))))\\b\\)?.{1,3}(?\u003cyear\u003e(1(8|9)|20)\\d{2}(?!p|i|\\d+|\\]|\\W\\d+)))+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e(?![(\\[]).+?)?(?:(?:[-_\\W](?\u003c![)\\[!]))*(?\u003cyear\u003e(1(8|9)|20)\\d{2}(?!p|i|(1(8|9)|20)\\d{2}|\\]|\\W(1(8|9)|20)\\d{2})))+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?(?:(?:[-_\\W](?\u003c![()\\[!]))*(?\u003cyear\u003e(\\[\\w *\\])))+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e(?![(\\[]).+?)?(?:(?:[-_\\W](?\u003c![)!]))*(?\u003cyear\u003e(1(8|9)|20)\\d{2}(?!p|i|\\d+|\\W\\d+)))+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?(?:(?:[-_\\W](?\u003c![)\\[!]))*(?\u003cyear\u003e(1(8|9)|20)\\d{2}(?!p|i|\\d+|\\]|\\W\\d+)))+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
  ],
  reportTitleRegexSeries: [
    {
      p: "^^(?\u003ctitle\u003e.+?\\((?\u003ctitleyear\u003e\\d{4})\\))[-_. ]+(?\u003cairyear\u003e19[4-9]\\d|20\\d\\d)(?\u003csep\u003e[-_]?)(?\u003cairmonth\u003e0\\d|1[0-2])\\k\u003csep\u003e(?\u003cairday\u003e[0-2]\\d|3[01])[-_. ]\\d{2}[-_. ]\\d{2}[-_. ]\\d{2}",
      i: true,
    },
    {
      p: "^(?\u003cairyear\u003e19[6-9]\\d|20\\d\\d)(?\u003csep\u003e[-_]?)(?\u003cairmonth\u003e0\\d|1[0-2])\\k\u003csep\u003e(?\u003cairday\u003e[0-2]\\d|3[01])(?!\\d)",
      i: true,
    },
    {
      p: "^(?:\\W*S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:e{1,2}(?\u003cepisode\u003e\\d{1,3}(?!\\d+)))+){2,}",
      i: true,
    },
    {
      p: "^(?:\\W*(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:x{1,2}(?\u003cepisode\u003e\\d{1,3}(?!\\d+)))+){2,}",
      i: true,
    },
    {
      p: "^(?:S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:[-_]|[ex]){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+))){2,})",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:[-_ ]?[ex])(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?\u003csplitepisode\u003e[a-d])(?:[ _.])))",
      i: true,
    },
    {
      p: "^(?:S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:[-_ ]?[ex])(?\u003cepisode\u003e\\d{2,3}(?!\\d+))))",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\](?:_|-|\\s|\\.)?)(?\u003ctitle\u003e.+?)[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+))(?:[-_. ])+\\((?:S(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2}(?!\\d+))))(?:v\\d+)?(?:\\)(?!\\d+)).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\](?:_|-|\\s|\\.)?)(?\u003ctitle\u003e.+?)[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+))(?:[-_. ](?\u003c![()\\[!]))+(?:S(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2}(?!\\d+))))(?:v\\d+)?(?:[_. ](?!\\d+)).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\](?:_|-|\\s|\\.)?)(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2}(?!\\d+)))+)(?:v\\d+)?(?:[_. ](?!\\d+)).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e.+?)[-_. ]+?(?:Episode)(?:[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\](?:_|-|\\s|\\.)?)(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?))+(?:_|-|\\s|\\.)+(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2}(?!\\d+)))+).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\](?:_|-|\\s|\\.)?)(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2}(?!\\d+)))+)(?:(?:_|-|\\s|\\.)+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+|\\-[a-z])))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e.+?[^-]+?)(?:(?\u003c![-_. ]|\\b[0]\\d+) - )[-_. ]?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+))\\s?~\\s?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+))(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e[^-]+?)[_. ]+?\\(Season[_. ](?\u003cseason\u003e\\d+)\\)[-_. ]+?(?:[-_. ]?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e[^]]+?)(?:[-_. ]{3}?(?\u003cabsoluteepisode\u003e\\d{2}(\\.\\d{1,2})?(?!-?\\d+|-[a-z]+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e[^-]+?)(?:(?\u003c![-_. ]|\\b[0]\\d+) - )(?:[-_. ]?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e.+?)[-_. ]+(?:S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?![ex]?\\d+))).+?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e[^-]+?)(?:(?\u003c![-_. ]|\\b[0]\\d+)[_ ]+)(?:[-_. ]?(?\u003cabsoluteepisode\u003e\\d{3}(\\.\\d{1,2})?(?!\\d+|-[a-z]+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e.+?)(?:(?\u003c!\\b[0]\\d+))(?:[. ]-[. ](?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[-])))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e.+?)(?:(?\u003c!\\b[0]\\d+))(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[-]))[. ]-[. ](?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[-]))(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?(?\u003ctitle\u003e.+?)[-_. ]+\\(?(?:[-_. ]?#?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+|-[a-z]+)))+\\)?(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:e|[-_. ]e){1,2}(?\u003cepisode\u003e\\d{1,3}(?!\\d+)))+){2,}",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:x{1,2}(?\u003cepisode\u003e\\d{1,3}(?!\\d+)))+){2,}",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+|(?:[ex]|\\W[ex]|_|-){1,2}\\d+))(?\u003cspecial\u003e\\.5[ .]\\[SP\\]))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+|(?:[ex]|\\W[ex]|_|-){1,2}\\d+))).+?(?:\\[.+?\\])(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:[ex]|\\W[ex]|-){1,2}(?\u003cepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+)))+)[-_. (]+?(?:[-_. ]?(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{3}(\\.\\d{1,2})?(?!\\d+|[pi])))+.+?\\[(?\u003csubgroup\u003e.+?)\\](?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))+).+?(?:\\[.+?\\])(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]Episode(?:[-_. ]+(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+(?:.+?)\\[(?\u003csubgroup\u003e.+?)\\].*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:_|-|\\s|\\.)+(?\u003cabsoluteepisode\u003e\\d{3}(\\.\\d{1,2})(?!\\d+)))+(?:.+?)\\[(?\u003csubgroup\u003e.+?)\\].*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+))[-_. ](\\(\\d{4}\\))[-_. ]\\[(?\u003csubgroup\u003e.+?)\\]",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e[^-]+?)(?:(?\u003c![-_. ]|\\b[0]\\d+) - )(?:[-_. ]?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])(?:$|\\.mkv)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:_|-|\\s|\\.)+(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+(?:[-_. ]+(?\u003cspecial\u003especial|ova|ovd))?[-_. ]+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cairdate\u003e\\d{4}\\W+[0-1][0-9]\\W+[0-3][0-9])(?!\\W+[0-3][0-9])[-_. ](?:s?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+)))(?:[ex](?\u003cepisode\u003e(?\u003c!\\d+)(?:\\d{1,3})(?!\\d+)))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cairyear\u003e\\d{4})\\W+(?\u003cairmonth\u003e[0-1][0-9])\\W+(?\u003cairday\u003e[0-3][0-9])(?!\\W+[0-3][0-9]).+?(?:s?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+)))(?:[ex](?\u003cepisode\u003e(?\u003c!\\d+)(?:\\d{1,3})(?!\\d+)))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?[-_. ](?:e\\d{2,3}(?!\\d+))[-_. ](?\u003cairyear\u003e\\d{4})\\W+(?\u003cairmonth\u003e[0-1][0-9])\\W+(?\u003cairday\u003e[0-3][0-9])(?!\\W+[0-3][0-9]).+?(?:\\[[a-z]+\\])",
      i: true,
    },
    {
      p: "^((?\u003ctitle\u003e.*?)[ ._]\\/[ ._])+\\(?S(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:\\W|_)?E?[ ._]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:-(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))?(?:[ ._]of[ ._](?\u003cepisodecount\u003e\\d{1,2}))?\\)?[ ._][\\(\\[]",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))E(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?:-(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))+(?:[-_. ]|$)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))E(?\u003cepisode\u003e\\d{1,2}(?!\\d+))(?:-(?\u003cepisode\u003e\\d{1,2}(?!\\d+)))+(?:[-_. ]|$)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:[ex]|\\W[ex]){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))*)(?:[-_. ]|$)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{4})(?!\\d+))(?:e|\\We|_){1,2}(?\u003cepisode\u003e\\d{2,4}(?!\\d+))(?:(?:\\-|e|\\We|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))*)\\W?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{4})(?!\\d+))(?:x|\\Wx){1,2}(?\u003cepisode\u003e\\d{2,4}(?!\\d+))(?:(?:\\-|x|\\Wx|_){1,2}(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))*)\\W?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:[-_\\W](?\u003c![()\\[!]))+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{2})(?!\\d+))(?:\\.)(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?:[-_. ]|$)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(Complete Series)?[-_. ]+(?:S|(?:Season|Saison|Series|Stagione)[_. ])(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:[-_. ]{1}|[-_. ]{3})(?:S|(?:Season|Saison|Series|Stagione)[_. ])?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:\\W+S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))\\W+(?:(?:(?:Part|Vol)\\W?|(?\u003c!\\d+\\W+)e|p)(?\u003cseasonpart\u003e\\d{1,2}(?!\\d+)))+)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e.+?)[-_. ]+?(?\u003cabsoluteepisode\u003e\\d{4}(\\.\\d{1,2})?(?!\\d+))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{4}(?!\\d+))[-_. ]\\[(?\u003csubgroup\u003e.+?)\\]",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?\\d{4})(?:\\W+(?:(?:Part\\W?|e)(?\u003cepisode\u003e\\d{1,2}(?!\\d+)))+)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:[-._ ][e])(?\u003cepisode\u003e\\d{2,3}(?!\\d+))(?:(?:\\-?[e])(?\u003cepisode\u003e\\d{2,3}(?!\\d+)))+",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cairyear\u003e\\d{4})[-_. ]+(?\u003cairmonth\u003e[0-1][0-9])[-_. ]+(?\u003cairday\u003e[0-3][0-9])(?![-_. ]+[0-3][0-9])[-_. ]+Part[-_. ]?(?\u003cpart\u003e[1-9])",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:\\W+(?:(?:(?\u003c!\\()Part\\W?|(?\u003c!\\d+\\W+)e)(?\u003cepisode\u003e\\d{1,2}(?!\\d+|\\))))+)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:\\W+(?:Part[-._ ](?\u003cepisode\u003eOne|Two|Three|Four|Five|Six|Seven|Eight|Nine)(?\u003e[-._ ])))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:\\W+(?:(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))of\\d+)+)",
      i: true,
    },
    {
      p: '(?:.*(?:\\"|^))(?\u003ctitle\u003e.*?)(?:[-_\\W](?\u003c![()\\[]))+(?:\\W?Season\\W?)(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:\\W|_)+(?:Episode\\W)(?:[-_. ]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))+',
      i: true,
    },
    {
      p: "(?:.*(?:^))(?\u003ctitle\u003e.*?)[-._ ]+\\[S(?\u003cseason\u003e(?\u003c!\\d+)\\d{2}(?!\\d+))(?:[E-]{1,2}(?\u003cepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+)))+\\]",
      i: true,
    },
    {
      p: "(?:.*(?:^))(?\u003ctitle\u003e.*?)[-._ ]+\\(S(?\u003cseason\u003e(?\u003c!\\d+)\\d{2}(?!\\d+))(?:[E-]{1,2}(?\u003cepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+)))+\\)",
      i: true,
    },
    {
      p: "(?:.*(?:^))(?\u003ctitle\u003e.*?)S(?\u003cseason\u003e(?\u003c!\\d+)\\d{2}(?!\\d+))(?:E(?\u003cepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+)))+",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]S(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:[-_. ]?[ex]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))+",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.*?)[ ._]\\(S(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:\\W|_)?E?[ ._]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:-(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))?\\)(?:[ ._]\\/[ ._])(?\u003ctitle\u003e.*?)[ ._]\\(",
      i: true,
    },
    {
      p: '(?:.*(?:\\"|^))(?\u003ctitle\u003e.*?)(?:\\W?|_)S(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:\\W|_)?Ep?[ ._]?(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))',
      i: true,
    },
    {
      p: '(?:.*(?:\\"|^))(?\u003ctitle\u003e.*?)(?:\\W?|_)S(?\u003cseason\u003e(?\u003c!\\d+)\\d{3}(?!\\d+))(?:\\W|_)?E(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))',
      i: true,
    },
    {
      p: "^(?:(?\u003ctitle\u003e.+?)(?:_|-|\\s|\\.)+)(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))(?:(?:\\-|[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e(?\u003c!\\d+)\\d{5}(?!\\d+)))",
      i: true,
    },
    {
      p: "^(?:(?\u003ctitle\u003e.+?)(?:_|-|\\s|\\.)+)(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))(?:(?:[-_. ]{1,3}ep){1,2}(?\u003cepisode\u003e(?\u003c!\\d+)\\d{5}(?!\\d+)))+",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:_|-|\\s|\\.)+S(?\u003cseason\u003e\\d{2}(?!\\d+))(\\W-\\W)E(?\u003cepisode\u003e(?\u003c!\\d+)\\d{2}(?!\\d+))(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?(?:[-_\\W](?\u003c![()\\[!]))+\\[(?:s)?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2})(?:(?:[ex])(?\u003cepisode\u003e\\d{2}))(?:(?:[-ex]){1,2}(?\u003cepisode\u003e\\d{2}))*\\].+?(?:\\.|$)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?S\\d{1,2})[-_. ]{3,}(?:EP)?(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[-]))",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)[-_. ]+?(?:Episode[-_. ]+?)(?\u003cabsoluteepisode\u003e\\d{1}(\\.\\d{1,2})?(?!\\d+))",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)(?\u003ctitle\u003e.+?)[-_. ]+?\\[(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?(?!\\d+))\\]",
      i: true,
    },
    {
      p: "^(?\u003cairyear\u003e\\d{2})(?\u003cairmonth\u003e[0-1][0-9])(?\u003cairday\u003e[0-3][0-9])(?![-_. ]+[0-3][0-9])[-_. ](?\u003ctitle\u003e.+?)[-_. ](?:Season[-_. ]?(?\u003cseason\u003e\\d{1,2})[-_. ])?(?:ep|#)(?\u003cepisode\u003e\\d{2,3})",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]+?(?:S|Season|Saison|Series|Stagione)[-_. ]?(?\u003cseason\u003e\\d{1,2}(?=[-_. ]\\d{4}[-_. ]+))(?\u003cextras\u003eEXTRAS|SUBPACK)?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]+?(?:S|Season|Saison|Series|Stagione)[-_. ]?(?\u003cseason\u003e\\d{1,2}(?![-_. ]?\\d+))(?:[-_. ]|$)+(?\u003cextras\u003eEXTRAS|SUBPACK)?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ]+?(?:S|Season|Saison|Series|Stagione)[-_. ]?(?\u003cseason\u003e\\d{4}(?![-_. ]?\\d+))(\\W+|_|$)(?\u003cextras\u003eEXTRAS|SUBPACK)?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_. ]+?Temporada.+?|\\[.+?\\])\\[Cap)(?:[-_. ]+(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2})(?\u003cepisode\u003e(?\u003c!e|x)(?:[1-9][0-9]|[0][1-9])))+(?:\\])",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?(?:(?:[_.-](?\u003c![()\\[!]))+(?\u003cseason\u003e(?\u003c!\\d+)[1-9])(?\u003cepisode\u003e[1-9][0-9]|[0][1-9])(?![a-z]|\\d+))+(?:[_.]|$)",
      i: true,
    },
    {
      p: "^(?:S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{4}(?!\\d+|i|p)))+)(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]|\\d{1,2}-))+S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:\\-|[ex]|\\W[ex]|_){1,2}(?\u003cepisode\u003e\\d{4}(?!\\d+|i|p)))+)\\W?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cairyear\u003e\\d{4})[-_. ]+(?\u003cairmonth\u003e[0-1][0-9])[-_. ]+(?\u003cairday\u003e[0-3][0-9])(?![-_. ]+[0-3][0-9])",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[_. ](?\u003cabsoluteepisode\u003e\\d{1,4})(?:[_. ]+)(?:BLM|B[oö]l[uü]m)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cambiguousairmonth\u003e[0-1][0-9])[-_. ]+(?\u003cambiguousairday\u003e[0-3][0-9])[-_. ]+(?\u003cairyear\u003e\\d{4})(?!\\d+)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003cambiguousairday\u003e[0-3][0-9])[-_. ]+(?\u003cambiguousairmonth\u003e[0-1][0-9])[-_. ]+(?\u003cairyear\u003e\\d{4})(?!\\d+)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?\\W*(?\u003c!\\d+)(?\u003cairyear\u003e\\d{4})(?\u003cairmonth\u003e[0-1][0-9])(?\u003cairday\u003e[0-3][0-9])(?!\\d+)",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:(?:_|-|\\s|\\.)+(?:e|ep)(?\u003cabsoluteepisode\u003e(\\d{3}|\\d{4})(\\.\\d{1,2})?))+[-_. ].*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)?(?:(?:[-_. ](?\u003c![()\\[!]))*(?\u003c!\\d{1,2}-)(?\u003cseason\u003e(?\u003c!\\d+|\\(|\\[|e|x)\\d{2})(?\u003cepisode\u003e(?\u003c!e|x)(?:[1-9][0-9]|[0][1-9])(?!p|i|\\d+|\\)|\\]|\\W\\d+|\\W(?:e|ep|x)\\d+)))+([-_. ]+|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ](?:Se\\.(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:[-_ ]?afl\\.)(?\u003cepisode\u003e\\d{1,3}(?!\\d+))(?:(?:[-]|[-_ ]en[-_ ])(?\u003cepisode\u003e\\d{1,3}(?!\\d+)))*))",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.*?)(?:(?:[-_\\W](?\u003c![()\\[!]))+S?(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))(?:(?:\\-|[ex]){1,2}(?\u003cepisode\u003e\\d{1}))+)+(\\W+|_|$)(?!\\\\)",
      i: true,
    },
    {
      p: "^(?:Season(?:_|-|\\s|\\.)(?\u003cseason\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+)))(?:_|-|\\s|\\.)(?\u003cepisode\u003e(?\u003c!\\d+)\\d{1,2}(?!\\d+))",
      i: true,
    },
    {
      p: "^(?:(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2})(?!\\d+))(?:-(?\u003cepisode\u003e\\d{2,3}(?!\\d+))))",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:_|\\s|\\.)+(?:e|ep)(?\u003cabsoluteepisode\u003e\\d{2,3}(\\.\\d{1,2})?)-(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{1,2}(\\.\\d{1,2})?(?!\\d+|-)).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:(?:_|-|\\s|\\.)+(?:e|ep)(?\u003cabsoluteepisode\u003e\\d{2,4}(\\.\\d{1,2})?))+[-_. ].*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ](?:Episode)(?:[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+)))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)[_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{1,2}(\\.\\d{1,2})?(?!\\d+))-(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{1,2}(\\.\\d{1,2})?(?!\\d+|-)).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)[-_. ]+(?:Episode|Episodio)(?:[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,4}(\\.\\d{1,2})?(?!\\d+|[ip])))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:[-_. ]\\[)(?:(?:-?)(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[ip])))+(?:\\][-_. ]).*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:[-_. ]+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,4}(\\.\\d{1,2})?(?!\\d+|[ip])))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ]?)?(?\u003ctitle\u003e.+?)(?:(?:[-_\\W](?\u003c![()\\[!]))+(?\u003cabsoluteepisode\u003e(?\u003c!\\d+)\\d{2,3}(\\.\\d{1,2})?(?!\\d+|[ip])))+.*?(?\u003chash\u003e[(\\[]\\w{8}[)\\]])?$",
      i: true,
    },
    {
      p: "^(?\u003ctitle\u003e.+?)[-_. ](?\u003cseason\u003e[0]?\\d?)(?:(?\u003cepisode\u003e\\d{2}){2}(?!\\d+))[-_. ]",
      i: true,
    },
    {
      p: "^(?:\\[(?\u003csubgroup\u003e.+?)\\][-_. ])?(?\u003ctitle\u003e.+?)[-_. ]+?[\\[(](?:S|Season|Saison|Series|Stagione)[-_. ]?(?\u003cseason\u003e\\d{1,2}(?![-_. ]?\\d+))(?:[-_. )\\]]|$)+(?\u003cextras\u003eEXTRAS|SUBPACK)?(?!\\\\)",
      i: true,
    },
    {
      p: "^(?:S?(?\u003cseason\u003e(?\u003c!\\d+)(?:\\d{1,2}|\\d{4})(?!\\d+))(?:(?:[-_ ]?[ex])(?\u003cepisode\u003e\\d{1}(?!\\d+))))",
      i: true,
    },
  ],
  seasonFolderRegexes: [
    {
      p: "^(Season[ ._-]*\\d+|Specials)$",
    },
  ],
  specialEpisodeTitleRegex: [
    {
      p: "\\.S\\d+E00\\.(?\u003cepisodetitle\u003e.+?)(?:\\.(?:720p|1080p|2160p|HDTV|WEB|WEBRip|WEB-DL)\\.|$)",
      i: true,
    },
    {
      p: "\\.S\\d+\\.Special\\.(?\u003cepisodetitle\u003e.+?)(?:\\.(?:720p|1080p|2160p|HDTV|WEB|WEBRip|WEB-DL)\\.|$)",
      i: true,
    },
  ],
} satisfies Record<string, Pattern[]>;
