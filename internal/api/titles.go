package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/hyprsh/kestrel/internal/api/oapi"
	"github.com/hyprsh/kestrel/internal/imports"
	"github.com/hyprsh/kestrel/internal/jobs"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/scoring"
	"github.com/hyprsh/kestrel/internal/settings/rootfolders"
	"github.com/hyprsh/kestrel/internal/slot"
	openapi_types "github.com/oapi-codegen/runtime/types"
)

func intPtr(n int) *int {
	if n == 0 {
		return nil
	}
	return &n
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func slotToAPI(s slot.Slot) oapi.SlotId { return oapi.SlotId(s.Key()) }

// metaProblem maps a provider failure to the API's problem codes.
func metaProblem(err error) error {
	var me *metadata.Error
	if !errors.As(err, &me) {
		return err
	}
	switch me.Code {
	case metadata.CodeNotFound:
		return problem(http.StatusNotFound, "not_found", "the metadata provider has no such title")
	case metadata.CodeAuth:
		return problem(http.StatusBadGateway, "upstream_unavailable", "The metadata provider refused or lacks an API key; set one in Settings or KESTREL_TMDB_API_KEY")
	case metadata.CodeRateLimited:
		return problem(http.StatusBadGateway, "upstream_unavailable", "The metadata provider is rate limiting Kestrel; try again shortly")
	}
	return problem(http.StatusBadGateway, "upstream_unavailable", "The metadata provider could not be reached: "+me.Message)
}

// view is who is looking at the Library: the household's release-date country and the clock.
func (s *server) view(ctx context.Context) (library.View, error) {
	region, _, err := s.profiles.Region(ctx)
	if err != nil {
		return library.View{}, err
	}
	return library.View{Country: region.Country, Now: s.opts.Clock()}, nil
}

const (
	posterThumb = "w92"
	posterPanel = "w185" // the add panel's poster
)

func (s *server) Lookup(ctx context.Context, r oapi.LookupRequestObject) (oapi.LookupResponseObject, error) {
	q := strings.TrimSpace(r.Params.Q)
	if q == "" {
		return nil, invalid("q", "required", "Say what to search for")
	}
	hits, didYouMean, err := metadata.Find(ctx, s.meta, q, func(f metadata.SearchResult) bool {
		return r.Params.Kind == nil || oapi.TitleKind(f.Kind) == *r.Params.Kind
	})
	if err != nil {
		return nil, metaProblem(err)
	}
	var movieIDs, seriesIDs []int
	for _, h := range hits {
		if h.Kind == metadata.Movie {
			movieIDs = append(movieIDs, h.TMDBID)
		} else {
			seriesIDs = append(seriesIDs, h.TMDBID)
		}
	}
	inMovies, err := s.library.InLibrary(ctx, library.Movie, movieIDs)
	if err != nil {
		return nil, err
	}
	inSeries, err := s.library.InLibrary(ctx, library.Series, seriesIDs)
	if err != nil {
		return nil, err
	}
	tvdb, err := s.bridge.Lookup(ctx, seriesIDs)
	if err != nil {
		return nil, metaProblem(err)
	}
	briefs := s.briefsOf(ctx, hits)
	out := oapi.LookupList{Items: []oapi.LookupResult{}, DidYouMean: strPtr(didYouMean)}
	for i, h := range hits {
		res := oapi.LookupResult{
			TmdbId: h.TMDBID, Title: h.Title, Year: intPtr(h.Year),
			Poster: strPtr(s.meta.ImageURL(h.PosterPath, posterThumb)), Addable: true,
			Ratings: ratingsOf(oapi.TitleKind(h.Kind), h.TMDBID, h.Rating),
		}
		res.OriginCountry = strPtr(h.OriginCountry)
		if b := briefs[i]; b != (metadata.Brief{}) {
			res.Network, res.Seasons, res.Runtime = strPtr(b.Network), intPtr(b.Seasons), intPtr(b.Runtime)
			if b.Country != "" {
				res.OriginCountry = &b.Country
			}
		}
		if h.Kind == metadata.Movie {
			res.Kind = oapi.Movie
			if id, ok := inMovies[h.TMDBID]; ok {
				res.InLibrary = &id
			}
		} else {
			res.Kind = oapi.Series
			b := tvdb[h.TMDBID]
			res.TvdbId = intPtr(b.ID)
			if b.ID == 0 {
				res.Addable = false
				res.NotAddableReason = &b.Reason
			}
			if id, ok := inSeries[h.TMDBID]; ok {
				res.InLibrary = &id
			}
		}
		out.Items = append(out.Items, res)
	}
	return oapi.Lookup200JSONResponse(out), nil
}

const (
	briefedHits   = 8               // how many of a search's first results are described further
	briefDeadline = 2 * time.Second // a slow TMDB leaves the rest undescribed rather than holding the search up
)

// briefsOf describes the first results of a search with one light TMDB call
// each, at the same time. A failed or late one leaves its result bare.
func (s *server) briefsOf(ctx context.Context, hits []metadata.SearchResult) []metadata.Brief {
	out := make([]metadata.Brief, len(hits))
	ctx, cancel := context.WithTimeout(ctx, briefDeadline)
	defer cancel()
	var wg sync.WaitGroup
	for i, h := range hits[:min(len(hits), briefedHits)] {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if got, err := s.meta.Brief(ctx, h.Kind, h.TMDBID); err == nil {
				out[i] = got
			}
		}()
	}
	wg.Wait()
	return out
}

func (s *server) LookupTitle(ctx context.Context, r oapi.LookupTitleRequestObject) (oapi.LookupTitleResponseObject, error) {
	var (
		name, overview, poster string
		year, runtime          int
		genres                 []string
		rel                    metadata.ReleaseDates
		tmdbID                 int
		kind                   = library.Movie
		rating                 metadata.AudienceRating
	)
	if r.Kind == oapi.Series {
		details, err := s.meta.Series(ctx, r.TmdbId)
		if err != nil {
			return nil, metaProblem(err)
		}
		name, overview, year, rel, tmdbID, kind = details.Title, details.Overview, details.Year, details.Ratings, details.TMDBID, library.Series
		rating = details.Rating
		poster, runtime, genres = details.PosterPath, details.Runtime, details.Genres
	} else {
		details, err := s.meta.Movie(ctx, r.TmdbId)
		if err != nil {
			return nil, metaProblem(err)
		}
		name, overview, year, rel, tmdbID = details.Title, details.Overview, details.Year, details.ReleaseDates, details.TMDBID
		rating = details.Rating
		poster, runtime, genres = details.PosterPath, details.Runtime, details.Genres
	}
	region, _, err := s.profiles.Region(ctx)
	if err != nil {
		return nil, err
	}
	all, err := s.profiles.List(ctx)
	if err != nil {
		return nil, err
	}
	order, err := s.slots.List(ctx)
	if err != nil {
		return nil, err
	}
	in, err := s.library.InLibrary(ctx, kind, []int{r.TmdbId})
	if err != nil {
		return nil, err
	}
	sug := library.Suggest(all, order, kind)
	certCountry, cert := rel.Certification(region.Country)
	out := oapi.LookupDetail{
		Kind: oapi.TitleKind(kind), TmdbId: tmdbID, Title: name, Year: intPtr(year), Overview: overview,
		Certification: strPtr(cert), CertificationCountry: strPtr(certCountry),
		Slots:   make([]oapi.SuggestedSlot, len(sug.Slots)),
		Ratings: ratingsOf(oapi.TitleKind(kind), tmdbID, rating),
		Poster:  strPtr(s.meta.ImageURL(poster, posterPanel)), Runtime: intPtr(runtime),
		Genres: append(make([]string, 0, len(genres)), genres...),
	}
	if id, ok := in[r.TmdbId]; ok {
		out.InLibrary = &id
	}
	for i, sl := range sug.Slots {
		out.Slots[i] = oapi.SuggestedSlot{Slot: slotToAPI(sl.Slot), Profile: sl.Profile.Key, Label: sl.Label, Reason: oapi.SuggestedSlotReason(sl.Reason)}
	}
	return oapi.LookupTitle200JSONResponse(out), nil
}

// LookupSeriesOverview is GET /lookup/series/{tmdb_id}/overview: a Series'
// overview for the add panel, read from TMDB and TheTVDB apart from the rest
// of the lookup so that TheTVDB never holds the panel up.
func (s *server) LookupSeriesOverview(ctx context.Context, r oapi.LookupSeriesOverviewRequestObject) (oapi.LookupSeriesOverviewResponseObject, error) {
	d, err := s.meta.Series(ctx, r.TmdbId)
	if err != nil {
		return nil, metaProblem(err)
	}
	tvdbID, err := metadata.TVDBIDOf(ctx, s.tvdb, d)
	if err != nil {
		return nil, metaProblem(err)
	}
	if tvdbID == 0 {
		return nil, problem(http.StatusNotFound, metadata.ReasonNotOnTVDB, "Kestrel could not find this Series on TheTVDB")
	}
	tv, err := s.tvdb.Series(ctx, tvdbID)
	if err != nil {
		return nil, metaProblem(err)
	}
	o := library.SummariseSeasons(tv.Episodes, s.opts.Clock())
	out := oapi.LookupSeries{
		Status: strPtr(tv.Status), Network: strPtr(d.Network), FirstAired: datePtr(o.FirstAired), LastAired: datePtr(o.LastAired),
		LatestSeason: intPtr(o.Latest), Seasons: make([]oapi.LookupSeason, len(o.Seasons)),
	}
	for i, se := range o.Seasons {
		out.Seasons[i] = oapi.LookupSeason{Number: se.Number, Episodes: se.Episodes, FirstAired: datePtr(se.FirstAired), LastAired: datePtr(se.LastAired)}
	}
	return oapi.LookupSeriesOverview200JSONResponse(out), nil
}

func datePtr(t *time.Time) *openapi_types.Date {
	if t == nil {
		return nil
	}
	return &openapi_types.Date{Time: *t}
}

// rowToAPI lists a row's Slot states in Slot order, each with the Slot's stored label.
func rowToAPI(r library.Row, order []slot.Record) oapi.TitleRow {
	out := oapi.TitleRow{
		Id: r.ID, Kind: oapi.TitleKind(r.Kind), Title: r.Title, PrimaryTitle: r.PrimaryTitle, Year: intPtr(r.Year),
		HasPoster: r.HasPoster, Monitored: r.Monitored, WantedSince: r.WantedSince, AddedAt: r.AddedAt, Size: r.Size, SearchedAt: r.SearchedAt,
	}
	if w := r.WantedEpisodes; w != nil {
		out.WantedEpisodes = &oapi.WantedEpisodes{Wanted: w.Wanted, LongMissing: w.LongMissing, Seasons: w.Seasons}
	}
	out.SlotStates = []oapi.SlotStateEntry{}
	for _, rec := range order {
		if s := r.Slots[rec.ID]; s != nil {
			e := oapi.SlotStateEntry{Slot: slotToAPI(rec.ID), Label: rec.Label, VersionId: s.VersionID, Profile: s.Profile, State: oapi.SlotState(s.State), LongMissing: s.LongMissing, WantedSince: s.WantedSince, EpisodesHave: s.EpisodesHave, EpisodesAired: s.EpisodesAired}
			out.SlotStates = append(out.SlotStates, e)
		}
	}
	return out
}

// titlesCacheTables are all tables whose writes can change GET /titles output.
// High-churn tables (events, health_issues, job_runs) are excluded so background traffic does not drop the cache.
var titlesCacheTables = []string{
	"titles", "title_aliases", "versions", "files", "file_misfits", "file_episodes",
	"title_release_dates", "seasons", "episodes", "search_state", "slots", "profiles",
	"settings", "version_searches",
}

func (s *server) ListTitles(ctx context.Context, r oapi.ListTitlesRequestObject) (oapi.ListTitlesResponseObject, error) {
	limit := 100
	if r.Params.Limit != nil {
		limit = *r.Params.Limit
	}
	if limit < 1 || limit > 10000 {
		return nil, invalid("limit", "invalid", "limit is between 1 and 10000")
	}
	at, err := readCursor(r.Params.Cursor, 0)
	if err != nil {
		return nil, err
	}
	offset := int(at)
	var f library.Filter
	if r.Params.Kind != nil {
		f.Kind = library.Kind(*r.Params.Kind)
	}
	if r.Params.Q != nil {
		f.Text = strings.TrimSpace(*r.Params.Q)
	}
	f.Wanted = r.Params.Wanted != nil && *r.Params.Wanted
	f.LongMissing = r.Params.LongMissing != nil && *r.Params.LongMissing
	if r.Params.Sort != nil {
		switch *r.Params.Sort {
		case "added_at":
		case "wanted_since":
			f.ByWantedSince = true
		default:
			return nil, invalid("sort", "invalid", "sort is added_at or wanted_since")
		}
	}
	view, err := s.view(ctx)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprintf("%s|%d|%d|%s|%s|%v|%v|%v|%s", view.Country, limit, offset, f.Kind, f.Text, f.Wanted, f.LongMissing, f.ByWantedSince, s.scoringPtr())
	return s.titlesResp.get(ctx, s.opts.Store, titlesCacheTables, view.Now, key, func() (rawJSONResponse, error) {
		rows, err := s.library.List(ctx, view, f)
		if err != nil {
			return nil, err
		}
		order, err := s.slots.List(ctx)
		if err != nil {
			return nil, err
		}
		out := oapi.TitleList{Items: []oapi.TitleRow{}}
		if offset > len(rows) {
			offset = len(rows)
		}
		end := offset + limit
		if end < len(rows) {
			out.NextCursor = cursorOf(int64(end))
		} else {
			end = len(rows)
		}
		out.Items = make([]oapi.TitleRow, 0, end-offset)
		for _, row := range rows[offset:end] {
			out.Items = append(out.Items, rowToAPI(row, order))
		}
		if err := s.withWantedSearches(ctx, out.Items); err != nil {
			return nil, err
		}
		if err := s.withUpgrades(ctx, out.Items); err != nil {
			return nil, err
		}
		return marshalRawJSON(out)
	})
}

var releaseTypeNames = map[metadata.ReleaseType]oapi.ReleaseDateEntryType{
	metadata.Premiere:          "premiere",
	metadata.TheatricalLimited: "theatrical_limited",
	metadata.Theatrical:        "theatrical",
	metadata.Digital:           "digital",
	metadata.Physical:          "physical",
	metadata.TV:                "tv",
}

// movieFormats names the Custom Formats the file of each of a Movie's Versions matches; nil for a Series.
func (s *server) movieFormats(ctx context.Context, d library.Detail) (map[int64][]scoring.MatchedFormat, error) {
	if d.Kind != library.Movie {
		return nil, nil
	}
	return s.imports.FileFormats(ctx, d.ID)
}

// detailToAPI shapes a Title; formats are the matched Custom Formats by file id (see movieFormats).
func detailToAPI(d library.Detail, country string, formats map[int64][]scoring.MatchedFormat) oapi.TitleDetail {
	_, cert := d.ReleaseDates.Certification(country)
	out := oapi.TitleDetail{
		Id: d.ID, Kind: oapi.TitleKind(d.Kind), TmdbId: intPtr(d.TMDBID), TvdbId: intPtr(d.TVDBID), ImdbId: strPtr(d.IMDbID),
		Title: d.Title, OriginalTitle: d.OriginalTitle, PrimaryTitle: d.PrimaryTitle, Year: intPtr(d.Year),
		OriginalLanguage: d.OriginalLanguage, Overview: d.Overview, Runtime: intPtr(d.Runtime), HasPoster: d.PosterPath != "",
		Monitored: d.Monitored, MetadataFrozen: d.MetadataFrozen, RootFolder: d.RootFolder, Folder: strPtr(d.Folder),
		AddedAt: d.AddedAt, RefreshedAt: d.RefreshedAt, Certification: strPtr(cert), SeriesStatus: strPtr(d.SeriesStatus),
		ReleaseDates: make([]oapi.ReleaseDateEntry, 0, len(d.ReleaseDates)), Requests: []oapi.RequestOrigin{}, Versions: make([]oapi.VersionDetail, 0, len(d.Versions)),
		Seasons: make([]oapi.Season, 0, len(d.Seasons)),
		Ratings: ratingsOf(oapi.TitleKind(d.Kind), d.TMDBID, d.Rating),
	}
	if d.Kind == library.Series {
		mode := oapi.SeriesMonitor(d.SeriesMonitor)
		out.SeriesMonitor = &mode
		out.MonitorNewSeasons = &d.MonitorOpts.NewSeasons
		out.MonitorSpecials = &d.MonitorOpts.Specials
		for _, se := range d.Seasons {
			out.Seasons = append(out.Seasons, oapi.Season{Number: se.Number, Monitored: se.Monitored})
		}
	}
	for _, r := range d.ReleaseDates {
		out.ReleaseDates = append(out.ReleaseDates, oapi.ReleaseDateEntry{
			Country: r.Country, Type: releaseTypeNames[r.Type], Date: r.Date, Certification: strPtr(r.Certification),
		})
	}
	for _, v := range d.Versions {
		ov := oapi.VersionDetail{
			Id: v.ID, Slot: slotToAPI(v.Slot), Profile: v.Profile, State: oapi.SlotState(v.State),
			LongMissing: v.LongMissing, WantedSince: v.WantedSince, AddedAt: v.AddedAt,
		}
		if f := v.File; f != nil {
			cfs := formatsToAPI(formats[f.ID])
			ov.File = fileSummary(f, &cfs)
		}
		if c := v.Coverage; c != nil {
			ov.Coverage = &oapi.VersionCoverage{Episodes: c.Episodes, Filled: c.Filled, Wanted: c.Wanted, LongMissing: c.LongMissing, Unmonitored: c.Unmonitored, Downloading: c.Downloading, DownloadingLongMissing: c.DownloadingLongMissing, Size: c.Size}
		}
		out.Versions = append(out.Versions, ov)
	}
	return out
}

// fileSummary is a file as the API tells it; cfs is nil where the Custom Formats are not matched (the list).
func fileSummary(f *library.File, cfs *[]oapi.CustomFormatMatch) *oapi.FileSummary {
	quality, languages := imports.Facts(f.ParsedRelease, f.Probe)
	media := imports.MediaFacts(f.ParsedRelease, f.Probe, f.ReleaseName)
	return &oapi.FileSummary{
		VideoCodec: strPtr(media.VideoCodec), Hdr: strPtr(media.HDR), AudioCodec: strPtr(media.AudioCodec), AudioChannels: strPtr(media.AudioChannels),
		Path: f.Path, Size: f.Size, ReleaseName: f.ReleaseName, Score: f.Score, ImportedAt: f.ImportedAt,
		Quality: strPtr(quality), Languages: &languages, Misfit: &f.Misfit,
		ReleaseGroup: strPtr(imports.ReleaseGroup(f.ParsedRelease)), CustomFormats: cfs,
	}
}

func (s *server) GetTitle(ctx context.Context, r oapi.GetTitleRequestObject) (oapi.GetTitleResponseObject, error) {
	view, err := s.view(ctx)
	if err != nil {
		return nil, err
	}
	d, err := s.library.Get(ctx, r.Id, view)
	if errors.Is(err, library.ErrNotFound) {
		return nil, problem(http.StatusNotFound, "not_found", "no such Title")
	}
	if err != nil {
		return nil, err
	}
	formats, err := s.movieFormats(ctx, d)
	if err != nil {
		return nil, err
	}
	out := detailToAPI(d, view.Country, formats)
	if err := s.origins(ctx, &out); err != nil {
		return nil, err
	}
	if err := s.withOffers(ctx, &out); err != nil {
		return nil, err
	}
	if err := s.withReports(ctx, &out); err != nil {
		return nil, err
	}
	if err := s.withSearches(ctx, &out); err != nil {
		return nil, err
	}
	return oapi.GetTitle200JSONResponse(out), nil
}

func (s *server) CreateTitle(ctx context.Context, r oapi.CreateTitleRequestObject) (oapi.CreateTitleResponseObject, error) {
	if r.Body == nil {
		return nil, invalid("body", "required", "a body is required")
	}
	b := r.Body
	if len(b.Versions) == 0 {
		return nil, invalid("versions", "required", "Pick at least one Slot")
	}
	if b.Seasons != nil && b.Kind != oapi.Series {
		return nil, invalid("seasons", "not_a_series", "Only a Series has seasons")
	}
	all, err := s.profiles.List(ctx)
	if err != nil {
		return nil, err
	}
	var specs []library.VersionSpec
	seen := map[slot.Slot]bool{}
	named := map[string]bool{}
	for i, v := range b.Versions {
		sl, err := s.slotFromAPI(ctx, v.Slot, fmt.Sprintf("versions[%d].slot", i))
		if err != nil {
			return nil, err
		}
		if seen[sl] {
			return nil, invalid(fmt.Sprintf("versions[%d].slot", i), "duplicate", "A Slot holds one Version")
		}
		field := fmt.Sprintf("versions[%d].profile", i)
		if err := profileProblem(field, all, v.Profile, kindOf(b.Kind)); err != nil {
			return nil, err
		}
		if named[v.Profile] {
			return nil, errProfileTaken(field)
		}
		named[v.Profile] = true
		seen[sl] = true
		specs = append(specs, library.VersionSpec{Slot: sl, Profile: v.Profile})
	}
	roots, _, err := s.rootFolders.Get(ctx)
	if err != nil {
		return nil, err
	}
	requested := ""
	if b.RootFolder != nil {
		requested = *b.RootFolder
	}
	root, err := roots.Pick(rootfolders.Kind(b.Kind), requested)
	switch {
	case errors.Is(err, rootfolders.ErrNotConfigured):
		return nil, invalid("root_folder", "not_found", rootfolders.Kind(b.Kind).NotConfiguredMessage())
	case errors.Is(err, rootfolders.ErrNoneSet):
		return nil, invalid("root_folder", "required", "Set a "+rootfolders.Kind(b.Kind).Noun()+" Root folder in Settings first")
	case err != nil:
		return nil, err
	}
	if b.Kind == oapi.Series {
		return s.createSeries(ctx, b, specs, root)
	}

	details, err := s.meta.Movie(ctx, b.TmdbId)
	if err != nil {
		return nil, metaProblem(err)
	}
	region, _, err := s.profiles.Region(ctx)
	if err != nil {
		return nil, err
	}
	id, err := s.library.AddMovie(ctx, library.AddMovie{
		Details: details, PrimaryLanguage: string(region.Primary), Versions: specs, RootFolder: root,
	})
	if err != nil {
		return nil, addProblem(err)
	}
	return s.added(ctx, newTitle{id, metadata.Movie, details.TMDBID, details.PosterPath, region.Country})
}

// addProblem is the 409 for a Title already in the Library; any other error as it is.
func addProblem(err error) error {
	var exists *library.ExistsError
	if errors.As(err, &exists) {
		return problem(http.StatusConflict, "conflict", fmt.Sprintf("Already in the Library as title %d", exists.ID))
	}
	return err
}

// newTitle is a Title CreateTitle just added, of either kind.
type newTitle struct {
	id         int64
	kind       metadata.Kind
	tmdbID     int
	posterPath string
	country    string
}

// added is the end of CreateTitle for both kinds: the search on add, the
// poster and the new Title read back.
func (s *server) added(ctx context.Context, t newTitle) (oapi.CreateTitleResponseObject, error) {
	s.jobs.Kick(jobs.Search) // search on add: the new Versions are due now
	// The poster is a nicety: a failed download is retried when it is first asked for.
	if _, err := s.posters.Ensure(ctx, t.kind, t.tmdbID, t.posterPath); err != nil && !errors.Is(err, metadata.ErrNoPoster) {
		s.opts.Logger.Warn("poster download failed", "tmdb_id", t.tmdbID, "err", err)
	}
	d, err := s.library.Get(ctx, t.id, library.View{Country: t.country, Now: s.opts.Clock()})
	if err != nil {
		return nil, err
	}
	return oapi.CreateTitle201JSONResponse(detailToAPI(d, t.country, nil)), nil
}

func (s *server) GetTitlePoster(ctx context.Context, r oapi.GetTitlePosterRequestObject) (oapi.GetTitlePosterResponseObject, error) {
	view, err := s.view(ctx)
	if err != nil {
		return nil, err
	}
	d, err := s.library.Get(ctx, r.Id, view)
	if errors.Is(err, library.ErrNotFound) {
		return nil, problem(http.StatusNotFound, "not_found", "no such Title")
	}
	if err != nil {
		return nil, err
	}
	path, err := s.posters.Ensure(ctx, d.Kind.PosterKind(), d.TMDBID, d.PosterPath)
	if errors.Is(err, metadata.ErrNoPoster) {
		return nil, problem(http.StatusNotFound, "not_found", "this Title has no poster")
	}
	if err != nil {
		return nil, metaProblem(err)
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	return oapi.GetTitlePoster200ImagejpegResponse{Body: f, ContentLength: info.Size()}, nil
}
