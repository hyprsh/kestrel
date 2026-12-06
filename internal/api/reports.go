package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/hyprsh/kestrel/internal/api/oapi"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/reports"
)

func reportToAPI(r reports.Report) oapi.Report {
	out := oapi.Report{
		Id: r.ID, Source: r.Source, SourceRef: r.SourceRef, TitleId: r.TitleID, VersionId: r.VersionID, Slot: slotToAPI(r.Slot),
		Target: oapi.ReportTarget(r.Target), Category: r.Category, Reporter: r.Reporter, Message: r.Message,
		Status: oapi.ReportStatus(r.Status), Note: r.Note, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
	if r.Target != reports.Movie {
		out.Season = &r.Season
	}
	if r.Target == reports.Episode {
		out.Episode = &r.Episode
	}
	return out
}

func reportProblem(err error) error {
	var un *reports.Unsupported
	switch {
	case errors.As(err, &un):
		return problem(http.StatusUnprocessableEntity, "unsupported_target", un.Reason)
	case errors.Is(err, reports.ErrNotFound):
		return problem(http.StatusNotFound, "not_found", "no such Report")
	}
	return err
}

func (s *server) CreateReport(ctx context.Context, r oapi.CreateReportRequestObject) (oapi.CreateReportResponseObject, error) {
	if r.Body == nil {
		return nil, invalid("body", "required", "a body is required")
	}
	b := r.Body
	in := reports.Input{
		Source: b.Source, SourceRef: b.SourceRef, Kind: library.Kind(b.Title.Kind), Target: reports.Target(b.Target),
		Numbering: deref(b.Numbering), Resolution: deref(b.Resolution), Category: b.Category, Reporter: b.Reporter, Message: deref(b.Message),
	}
	if b.Title.TmdbId != nil {
		in.TMDBID = *b.Title.TmdbId
	}
	if b.Title.TvdbId != nil {
		in.TVDBID = *b.Title.TvdbId
	}
	if b.Season != nil {
		in.Season = *b.Season
	}
	if b.Episode != nil {
		in.Episode = *b.Episode
	}
	if b.EpisodeTvdbId != nil {
		in.EpisodeTVDBID = *b.EpisodeTvdbId
	}
	if b.EpisodeAirDate != nil {
		in.AirDate = b.EpisodeAirDate.String()
	}
	switch {
	case in.Source == "" || in.SourceRef == "":
		return nil, invalid("source_ref", "required", "source and source_ref are required")
	case in.Target != reports.Movie && in.Target != reports.Series && b.Season == nil:
		return nil, invalid("season", "required", "a season or an episode target names its season")
	case in.Target == reports.Episode && b.Episode == nil && b.EpisodeTvdbId == nil && b.EpisodeAirDate == nil:
		return nil, invalid("episode", "required", "an episode target names its episode, its TheTVDB id or its air date")
	}
	rep, created, err := s.reports.Submit(ctx, in)
	if err != nil {
		return nil, reportProblem(err)
	}
	if !created {
		return oapi.CreateReport200JSONResponse(reportToAPI(rep)), nil
	}
	return oapi.CreateReport201JSONResponse(reportToAPI(rep)), nil
}

func (s *server) ListReports(ctx context.Context, r oapi.ListReportsRequestObject) (oapi.ListReportsResponseObject, error) {
	out := oapi.ReportList{Items: []oapi.Report{}}
	if r.Params.Source != nil && r.Params.SourceRef != nil {
		rep, err := s.reports.Find(ctx, *r.Params.Source, *r.Params.SourceRef)
		if err == nil {
			out.Items = append(out.Items, reportToAPI(rep))
		} else if !errors.Is(err, reports.ErrNotFound) {
			return nil, err
		}
	}
	if r.Params.Id != nil {
		for _, id := range *r.Params.Id {
			rep, err := s.reports.Get(ctx, id)
			if errors.Is(err, reports.ErrNotFound) {
				continue
			}
			if err != nil {
				return nil, err
			}
			out.Items = append(out.Items, reportToAPI(rep))
		}
	}
	return oapi.ListReports200JSONResponse(out), nil
}

func (s *server) PatchReport(ctx context.Context, r oapi.PatchReportRequestObject) (oapi.PatchReportResponseObject, error) {
	if r.Body == nil {
		return nil, invalid("body", "required", "a body is required")
	}
	st := reports.Status(r.Body.Status)
	if st != reports.Open && st != reports.Resolved {
		return nil, invalid("status", "invalid", "status is open or resolved")
	}
	rep, err := s.reports.SetStatus(ctx, r.Id, st)
	if err != nil {
		return nil, reportProblem(err)
	}
	return oapi.PatchReport200JSONResponse(reportToAPI(rep)), nil
}

// withReports puts each Version's open Reports on a Title's detail.
func (s *server) withReports(ctx context.Context, d *oapi.TitleDetail) error {
	open, err := s.reports.OpenOfTitle(ctx, d.Id)
	if err != nil {
		return err
	}
	for i := range d.Versions {
		var mine []oapi.Report
		for _, r := range open {
			if r.VersionID == d.Versions[i].Id {
				mine = append(mine, reportToAPI(r))
			}
		}
		if mine != nil {
			d.Versions[i].Reports = &mine
		}
	}
	return nil
}
