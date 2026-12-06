package silo

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	pluginv1 "github.com/Silo-Server/silo-plugin-sdk/pkg/pluginproto/silo/plugin/v1"
)

// source is how Kestrel names Silo on a Report.
const source = "silo"

// Tracker is the issue_tracker.v1 server: it files a Silo issue about a file
// as a Kestrel Report, which blocklists the file's Release and replaces the
// file, and reads the Report's status back. It keeps no state and no
// credentials: every call carries its connection.
type Tracker struct {
	pluginv1.UnimplementedIssueTrackerServer
	opts Options
}

// NewTracker returns a Tracker.
func NewTracker(o Options) *Tracker { return &Tracker{opts: o} }

func (t *Tracker) client(c *pluginv1.TrackerConnection) (*client, error) {
	if c == nil {
		return nil, errors.New("no Kestrel connection was given")
	}
	return newClient(t.opts.HTTP, c.GetBaseUrl(), c.GetApiKey())
}

// Wire shapes of the Report API, the parts the plugin reads and writes.

type reportCreate struct {
	Source      string       `json:"source"`
	SourceRef   string       `json:"source_ref"`
	Title       requestTitle `json:"title"`
	Target      string       `json:"target"`
	Season      *int         `json:"season,omitempty"`
	Episode     *int         `json:"episode,omitempty"`
	Numbering   string       `json:"numbering,omitempty"`
	EpisodeTVDB *int         `json:"episode_tvdb_id,omitempty"`
	AirDate     string       `json:"episode_air_date,omitempty"`
	Resolution  string       `json:"resolution,omitempty"`
	Category    string       `json:"category"`
	Reporter    string       `json:"reporter"`
	Message     string       `json:"message,omitempty"`
}

type kestrelReport struct {
	ID     int64  `json:"id"`
	Status string `json:"status"`
	Note   string `json:"note"`
}

// filingRef is the key a filing is idempotent on: the filing_ref, or the Silo
// issue id from a host that sends none.
func filingRef(i *pluginv1.TrackerIssue) string {
	if ref := i.GetFilingRef(); ref != "" {
		return ref
	}
	return i.GetSiloIssueId()
}

func reportOf(i *pluginv1.TrackerIssue) reportCreate {
	kind := "series"
	if i.GetTargetKind() == "movie" {
		kind = "movie"
	}
	ids := i.GetIds()
	out := reportCreate{
		Source: source, SourceRef: filingRef(i),
		Title:  requestTitle{Kind: kind, TMDBID: intID(ids["tmdb"]), TVDBID: intID(ids["tvdb"])},
		Target: i.GetTargetKind(), Numbering: i.GetNumbering(), EpisodeTVDB: intID(i.GetEpisodeIds()["tvdb"]), AirDate: i.GetEpisodeAirDate(),
		Resolution: i.GetVersion().GetResolution(), Category: i.GetCategory(), Reporter: i.GetReporter().GetDisplayName(), Message: i.GetMessage(),
	}
	if imdb := ids["imdb"]; imdb != "" {
		out.Title.IMDbID = &imdb
	}
	if i.SeasonNumber != nil {
		n := int(i.GetSeasonNumber())
		out.Season = &n
	}
	if i.EpisodeNumber != nil {
		n := int(i.GetEpisodeNumber())
		out.Episode = &n
	}
	return out
}

func externalID(id int64) string { return strconv.FormatInt(id, 10) }

// CreateIssue files the issue as a Kestrel Report. Kestrel is idempotent on
// the filing_ref, so a repeated create answers "found".
func (t *Tracker) CreateIssue(ctx context.Context, in *pluginv1.CreateTrackerIssueRequest) (*pluginv1.CreateTrackerIssueResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return &pluginv1.CreateTrackerIssueResponse{Outcome: "retry", Message: err.Error(), NothingFiled: true}, nil
	}
	var r kestrelReport
	status, err := cl.do(ctx, http.MethodPost, "/reports", reportOf(in.GetIssue()), &r)
	var ae *apiError
	switch {
	case errors.As(err, &ae) && ae.Code == "unsupported_target":
		return &pluginv1.CreateTrackerIssueResponse{Outcome: "unsupported_target", Message: ae.Detail}, nil
	case errors.As(err, &ae) && ae.Code == "validation":
		// Sending it again cannot help: the admin's Retry can, after an upgrade.
		return &pluginv1.CreateTrackerIssueResponse{Outcome: "held", Message: ae.Error(), NothingFiled: true}, nil
	case errors.As(err, &ae) && ae.Status/100 == 4:
		return &pluginv1.CreateTrackerIssueResponse{Outcome: "retry", Message: ae.Error(), NothingFiled: true}, nil
	case err != nil:
		return &pluginv1.CreateTrackerIssueResponse{Outcome: "retry", Message: err.Error()}, nil
	}
	outcome := "created"
	if status == http.StatusOK {
		outcome = "found"
	}
	return &pluginv1.CreateTrackerIssueResponse{Outcome: outcome, ExternalId: externalID(r.ID), Status: r.Status}, nil
}

// FindIssue reads the Report filed for the filing_ref. Kestrel files a Report
// within one call, so none found is none filed.
func (t *Tracker) FindIssue(ctx context.Context, in *pluginv1.FindTrackerIssueRequest) (*pluginv1.FindTrackerIssueResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return &pluginv1.FindTrackerIssueResponse{Outcome: "retry", Message: err.Error()}, nil
	}
	q := url.Values{"source": {source}, "source_ref": {filingRef(in.GetIssue())}}
	var out struct {
		Items []kestrelReport `json:"items"`
	}
	if _, err := cl.do(ctx, http.MethodGet, "/reports?"+q.Encode(), nil, &out); err != nil {
		return &pluginv1.FindTrackerIssueResponse{Outcome: "retry", Message: err.Error()}, nil
	}
	if len(out.Items) == 0 {
		return &pluginv1.FindTrackerIssueResponse{Outcome: "not_found"}, nil
	}
	r := out.Items[0]
	return &pluginv1.FindTrackerIssueResponse{Outcome: "found", ExternalId: externalID(r.ID), Status: r.Status}, nil
}

// GetIssues reads the Reports' status, with Kestrel's note on what it did. A
// Report Kestrel leaves out is gone: its Version was removed.
func (t *Tracker) GetIssues(ctx context.Context, in *pluginv1.GetTrackerIssuesRequest) (*pluginv1.GetTrackerIssuesResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return nil, err
	}
	q := url.Values{}
	for _, id := range in.GetExternalIds() {
		if _, err := strconv.ParseInt(id, 10, 64); err == nil {
			q.Add("id", id)
		}
	}
	var out struct {
		Items []kestrelReport `json:"items"`
	}
	if len(q) > 0 {
		if _, err := cl.do(ctx, http.MethodGet, "/reports?"+q.Encode(), nil, &out); err != nil {
			return nil, err
		}
	}
	got := map[string]kestrelReport{}
	for _, r := range out.Items {
		got[externalID(r.ID)] = r
	}
	res := &pluginv1.GetTrackerIssuesResponse{}
	for _, id := range in.GetExternalIds() {
		st := &pluginv1.TrackerIssueState{ExternalId: id, Outcome: "missing"}
		if _, err := strconv.ParseInt(id, 10, 64); err != nil {
			st.Outcome, st.Message = "error", "not a Kestrel Report id"
		} else if r, ok := got[id]; ok {
			st.Outcome, st.Status, st.Note = "found", r.Status, r.Note
		}
		res.States = append(res.States, st)
	}
	return res, nil
}

// SetIssueStatus opens or resolves the Report. Resolving it stops Kestrel's
// search for another release; opening a resolved one replaces its new files.
func (t *Tracker) SetIssueStatus(ctx context.Context, in *pluginv1.SetTrackerIssueStatusRequest) (*pluginv1.SetTrackerIssueStatusResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return &pluginv1.SetTrackerIssueStatusResponse{Outcome: "retry", Message: err.Error()}, nil
	}
	if _, err := strconv.ParseInt(in.GetExternalId(), 10, 64); err != nil {
		return &pluginv1.SetTrackerIssueStatusResponse{Outcome: "missing"}, nil
	}
	var r kestrelReport
	_, err = cl.do(ctx, http.MethodPatch, "/reports/"+in.GetExternalId(), map[string]string{"status": in.GetStatus()}, &r)
	var ae *apiError
	switch {
	case errors.As(err, &ae) && ae.Status == http.StatusNotFound:
		return &pluginv1.SetTrackerIssueStatusResponse{Outcome: "missing"}, nil
	case err != nil:
		return &pluginv1.SetTrackerIssueStatusResponse{Outcome: "retry", Message: err.Error()}, nil
	}
	return &pluginv1.SetTrackerIssueStatusResponse{Outcome: "done", Status: r.Status}, nil
}

// TestConnection authenticates with the API key and compares the API major.
func (t *Tracker) TestConnection(ctx context.Context, in *pluginv1.TestTrackerConnectionRequest) (*pluginv1.TestTrackerConnectionResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return &pluginv1.TestTrackerConnectionResponse{Message: err.Error()}, nil
	}
	ok, msg := testConnection(ctx, cl)
	return &pluginv1.TestTrackerConnectionResponse{Ok: ok, Message: msg}, nil
}

// Validate checks the address without contacting Kestrel. Reports live in one
// Kestrel, so its normalised address is the tracker namespace.
func (t *Tracker) Validate(_ context.Context, in *pluginv1.ValidateTrackerConnectionRequest) (*pluginv1.ValidateTrackerConnectionResponse, error) {
	cl, err := t.client(in.GetConnection())
	if err != nil {
		return &pluginv1.ValidateTrackerConnectionResponse{FormError: err.Error()}, nil
	}
	u, _ := url.Parse(cl.base)
	u.Host = strings.ToLower(u.Host)
	return &pluginv1.ValidateTrackerConnectionResponse{TrackerNamespace: u.String()}, nil
}
