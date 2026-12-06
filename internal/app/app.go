// Package app is Kestrel's composition root: it builds every module, wires
// them together through their interfaces and hands the API the ones it calls.
// cmd/kestrel and the API tests both start a Kestrel through it, so a test
// drives the same wiring as the binary. It holds no behaviour of its own: the
// rules it wires (which provider errors count against health, which files are
// re-scored when) live in the modules and in jobs. Applying the Config File
// (configfile.go) only orders the modules' own checks and writers.
package app

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/api"
	"github.com/hyprsh/kestrel/internal/downloads"
	"github.com/hyprsh/kestrel/internal/health"
	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/imports"
	"github.com/hyprsh/kestrel/internal/indexers"
	"github.com/hyprsh/kestrel/internal/jobs"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/plextv"
	"github.com/hyprsh/kestrel/internal/plugin"
	"github.com/hyprsh/kestrel/internal/plugin/instances"
	"github.com/hyprsh/kestrel/internal/probe"
	"github.com/hyprsh/kestrel/internal/reports"
	"github.com/hyprsh/kestrel/internal/requests"
	"github.com/hyprsh/kestrel/internal/scoring"
	"github.com/hyprsh/kestrel/internal/scoring/profiles"
	"github.com/hyprsh/kestrel/internal/scoring/trashsync"
	"github.com/hyprsh/kestrel/internal/settings"
	"github.com/hyprsh/kestrel/internal/settings/display"
	"github.com/hyprsh/kestrel/internal/settings/rootfolders"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/slot/presets"
	"github.com/hyprsh/kestrel/internal/slot/slots"
	"github.com/hyprsh/kestrel/internal/store"
	"github.com/hyprsh/kestrel/internal/updates"
	"github.com/hyprsh/kestrel/internal/watchahead"
	"github.com/hyprsh/kestrel/internal/watchlist"
)

// plexPageDelay is the pause between two pages of a friend's Watchlist, which Plex asks for.
const plexPageDelay = 5 * time.Second

// Options configures a Kestrel. The embedded api.Options is the HTTP side: the
// version, the routing prefix, the store, the SPA, the logger, the clock and
// the test knobs of the API.
type Options struct {
	api.Options
	// Plugins is the explicit list of compiled-in plugins (cmd/kestrel fills it);
	// nil means none.
	Plugins *plugin.Registry
	// MediaRefreshDelay is how long changes to a Title folder are collected
	// before the media servers are told; 0 means 10 s. Tests shorten it.
	MediaRefreshDelay time.Duration
	// DataDir is the media mount (KESTREL_DATA_DIR); it prefills the Root folders.
	DataDir string
	// ConfigDir is the config dir (KESTREL_CONFIG_DIR); posters are cached under it.
	ConfigDir string
	// TMDBAPIKey is KESTREL_TMDB_API_KEY.
	TMDBAPIKey string
	// TVDBAPIKey is KESTREL_TVDB_API_KEY.
	TVDBAPIKey string
	// TMDBAPIURL, TMDBImageURL and TVDBAPIURL are KESTREL_TMDB_API_URL,
	// KESTREL_TMDB_IMAGE_URL and KESTREL_TVDB_API_URL: the base URLs of the
	// real clients and the poster cache. Empty means the real services.
	TMDBAPIURL   string
	TMDBImageURL string
	TVDBAPIURL   string
	// PlexTVURL and PlexAppURL are KESTREL_PLEX_TV_URL and KESTREL_PLEX_APP_URL:
	// plex.tv's API and the Plex web app's sign-in page. Empty means the real ones.
	PlexTVURL  string
	PlexAppURL string
	// TVDB is the TheTVDB client; nil means the real one, with the key chosen by
	// the same precedence as TMDB's. Tests inject a client pointed at fixtures.
	TVDB metadata.TVDBProvider
	// Metadata is the metadata provider; nil means TMDB, with the key chosen by
	// precedence: UI override, TMDBAPIKey, embedded. Tests inject a client
	// pointed at recorded fixtures.
	Metadata metadata.Provider
	// Posters is the poster cache; nil means one under ConfigDir.
	Posters *metadata.Posters
	// Prober reads downloaded files for Imports; nil means the ffprobe on PATH.
	Prober probe.Prober
	// RenameFolder renames a Title folder when a Title moves to another Root
	// folder; nil means os.Rename. Tests answer EXDEV with it to cross a
	// filesystem boundary that a temp dir does not have.
	RenameFolder func(oldpath, newpath string) error
	// DiskSpace reads the free space of a path for the disk checks; nil means the
	// operating system's. Tests inject a full disk.
	DiskSpace func(path string) (health.Space, error)
	// GitHubAPI is the GitHub API root for the update check; empty means api.github.com. Tests inject a fake.
	GitHubAPI string
	// TrashSource is where TRaSH updates come from. Nil means none: no daily check,
	// and "Update from TRaSH" answers 502. cmd/kestrel passes trashsync.GitHub{}.
	TrashSource trashsync.Source
}

// App is Kestrel's wired services: the HTTP handler and the background loops.
// cmd/kestrel serves Handler and runs Jobs; tests drive Jobs pass by pass.
type App struct {
	// Handler is the whole HTTP handler, mounted under Options.BaseURL.
	Handler http.Handler
	// Jobs is the loop runner. It does nothing until Run, except that Kick and
	// Pass work at once.
	Jobs *jobs.Runner
	// Health raises and clears Needs attention rows.
	Health *health.Service

	mediaRefresh *imports.Refresher
	slotRenamer  *imports.SlotRenamer
	declarer     declarer
}

// Close is the shutdown of what New started that is neither the handler nor a
// loop: it sends the media-server refreshes still waiting for their delay, for
// as long as ctx allows, then stops the media-server Refresher. Call it after
// the HTTP server and Jobs have stopped, so no change comes after it, and
// before the store closes.
func (a *App) Close(ctx context.Context) {
	a.slotRenamer.Close()
	a.mediaRefresh.Flush(ctx)
	a.mediaRefresh.Close()
}

// NewHandler returns the whole HTTP handler, mounted under opts.BaseURL. The
// loops behind it do not run; use New and App.Jobs for that.
func NewHandler(opts Options) http.Handler { return New(opts).Handler }

// New builds the modules, wires them and returns the handler and the loops.
func New(opts Options) *App {
	if opts.Logger == nil {
		opts.Logger = slog.Default()
	}
	if opts.Clock == nil {
		opts.Clock = time.Now
	}
	if opts.Plugins == nil {
		opts.Plugins = plugin.NewRegistry()
	}
	st := opts.Store
	if n, err := imports.BackfillMedia(context.Background(), st.Write()); err != nil {
		opts.Logger.Warn("reading codecs off stored release names failed", "err", err)
	} else if n > 0 {
		opts.Logger.Info("read codecs and audio formats off stored release names", "files", n)
	}
	appSettings := settings.New(st)
	pluginInstances := instances.NewService(st, opts.Plugins)
	pluginInstances.SetClock(opts.Clock)
	pluginInstances.SetLogger(opts.Logger)
	hist := history.New(st, opts.Clock, opts.Logger)

	embedded, err := scoring.Embedded()
	if err != nil {
		panic("app: the embedded TRaSH snapshot is invalid: " + err.Error())
	}
	live := scoring.NewHolder(embedded)
	profs := profiles.New(st, appSettings)
	profs.UseScoring(live)
	profs.UseLogger(opts.Logger)
	slotSvc := slots.New(st)
	roots := rootfolders.New(appSettings, opts.DataDir)
	disp := display.New(appSettings)
	lib := library.New(st, opts.Clock).WithHistory(hist).WithCountry(func(ctx context.Context) string {
		region, _, err := profs.Region(ctx)
		if err != nil {
			return ""
		}
		return region.Country
	})

	keys := metadata.NewKeys(appSettings, opts.TMDBAPIKey, opts.TVDBAPIKey)
	var meta metadata.Provider = opts.Metadata
	// TMDB's answers carry the time; health compares it with the server's clock (bound below, once health exists).
	var observeClock func(reference, local time.Time)
	if meta == nil {
		meta = metadata.NewTMDB(metadata.TMDBOptions{
			BaseURL: opts.TMDBAPIURL, ImageBase: opts.TMDBImageURL, Keys: keys,
			OnClock: func(reference, local time.Time) { observeClock(reference, local) },
		})
	}
	var tvdb metadata.TVDBProvider = opts.TVDB
	if tvdb == nil {
		tvdb = metadata.NewTVDB(metadata.TVDBOptions{BaseURL: opts.TVDBAPIURL, Keys: keys})
	}
	posters := opts.Posters
	if posters == nil {
		posters = metadata.NewPosters(metadata.PostersOptions{ConfigDir: opts.ConfigDir, ImageBase: opts.TMDBImageURL})
	}

	plexTV := plextv.New(plextv.Options{BaseURL: opts.PlexTVURL, AppURL: opts.PlexAppURL, Version: opts.Version, PageDelay: plexPageDelay})

	indexerHost := indexers.New(pluginInstances, st, opts.Clock)
	indexerHost.SetLogger(opts.Logger)
	indexerHost.SetHistory(hist)
	downloadHost := downloads.New(pluginInstances)
	downloadHost.SetKeep(func(ctx context.Context) ([]string, error) {
		f, _, err := roots.Get(ctx)
		return append(append([]string{}, f.Movies...), f.Series...), err
	})
	// The probes read meta and tvdb when they run, which is after the wrappers below
	// replace them: a probe is a call like any other and reaches health through them.
	probes := metadataProbes(keys, func() metadata.Provider { return meta }, func() metadata.TVDBProvider { return tvdb })
	healthSvc := health.New(healthDeps(opts, appSettings, roots, pluginInstances, downloadHost, hist, probes))
	observeClock = func(reference, local time.Time) {
		healthSvc.ObserveClock(history.WithTrigger(context.Background(), history.Job(history.TriggerJob, "clock check")), providerTMDB, reference, local)
	}
	watchHealth(healthSvc, downloadHost, indexerHost, pluginInstances)
	meta = observedMeta{Provider: meta, h: healthSvc}
	tvdb = observedTVDB{TVDBProvider: tvdb, h: healthSvc}

	pause := acquire.NewPause(appSettings, opts.Clock)
	acq, err := acquire.New(acquire.Deps{
		Store: st, Clock: opts.Clock, Library: lib, Profiles: profs,
		Indexers: indexerHost, Downloads: downloadHost, History: hist, Scoring: live, Pause: pause, Slots: slotSvc, Logger: opts.Logger,
	})
	if err != nil {
		panic("app: acquire cannot start: " + err.Error())
	}
	// A recovered download client or indexer says which Grabs its outage held up.
	healthSvc.WithHeldUp(func(ctx context.Context, kind health.Kind, instanceID int64, since time.Time) (int, int, error) {
		if kind != health.KindIndexer {
			instanceID = 0
		}
		return acq.HeldUp(ctx, instanceID, since)
	})
	prober := opts.Prober
	if prober == nil {
		prober = probe.Default()
	}
	folderFeed := imports.NewFolderFeed(st, opts.Clock)
	mediaRefresh := imports.NewRefresher(imports.RefresherDeps{
		Servers: imports.InstanceServers(pluginInstances), Health: healthSvc, Checks: pluginInstances, Feed: folderFeed, Logger: opts.Logger, Delay: opts.MediaRefreshDelay,
	})
	imp, err := imports.New(imports.Deps{
		Library: lib, Renames: lib, Slots: slotSvc, Profiles: profs, Prober: prober, Clock: opts.Clock, Health: healthSvc,
		FolderChanged: mediaRefresh.FolderChanged, Scoring: live, Rename: opts.RenameFolder, History: hist, Blocklist: acq,
	})
	if err != nil {
		panic("app: Import cannot start: " + err.Error())
	}
	// A new Slot label, from the API or the Config File, renames that Slot's files (ADR 0024).
	// The rename runs as a persisted background job, so saving a label (and a
	// Config File applied at startup) never waits for the files.
	slotRenamer := imports.NewSlotRenamer(imports.SlotRenamerDeps{
		Store: st, Rename: imp.RenameSlotProgress, Label: imp.SlotLabel, Health: healthSvc, Clock: opts.Clock, Logger: opts.Logger,
	})
	slotSvc.OnRelabel(func(ctx context.Context, id slot.Slot) {
		if err := slotRenamer.Enqueue(context.WithoutCancel(ctx), id); err != nil {
			opts.Logger.Warn("queueing the rename of a Slot's files after its label changed failed", "slot", string(id), "err", err)
		}
	})
	if err := slotRenamer.Resume(history.WithTrigger(context.Background(), history.Job(history.TriggerStartup, ""))); err != nil {
		opts.Logger.Warn("resuming the Slot file renames failed", "err", err)
	}
	adoption, err := imports.NewAdoption(imports.AdoptionDeps{
		Store: st, Library: lib, Profiles: profs, Meta: meta, TVDB: tvdb, Prober: prober, Roots: roots, Scoring: live,
		History: hist, Clock: opts.Clock, Logger: opts.Logger, FolderChanged: mediaRefresh.FolderChanged,
		Rescore: func(ctx context.Context, titleID int64) error {
			_, err := imp.RescoreTitles(ctx, live.Current(), []int64{titleID}, "Adoption re-scored the Title under the settings of now", nil)
			return err
		},
	})
	if err != nil {
		panic("app: Adoption cannot start: " + err.Error())
	}
	cleanup := imports.NewCleanup(imports.CleanupDeps{Library: lib, Profiles: profs, History: hist, Clock: opts.Clock, FolderChanged: mediaRefresh.FolderChanged})
	remover := imports.NewRemover(imports.RemoverDeps{
		Library: lib, Downloads: acq, Health: healthSvc, Posters: posters, FolderChanged: mediaRefresh.FolderChanged, Clock: opts.Clock,
	})

	var upd *updates.Service
	trash := trashsync.New(trashsync.Deps{
		Holder: live, Settings: appSettings, Source: opts.TrashSource, Health: healthSvc, Bundled: scoring.EmbeddedFiles(), Clock: opts.Clock, Logger: opts.Logger,
	})
	trashUpdates := jobs.NewTrashUpdates(jobs.TrashUpdatesDeps{
		Snapshots: trash, Holder: live, Library: lib, Rescorer: imp, History: hist, Logger: opts.Logger,
		Profiles: func(ctx context.Context) ([]scoring.UsedProfile, error) {
			region, _, err := profs.Region(ctx)
			if err != nil {
				return nil, err
			}
			all, err := profs.List(ctx)
			var out []scoring.UsedProfile
			for _, p := range all {
				if p.Enabled {
					out = append(out, scoring.UsedProfile{Name: p.Name, Spec: p.Spec(region.Primary.Release())})
				}
			}
			return out, err
		},
		// Without a source there is nothing to check daily; the loop still runs
		// for a Primary Language change's re-score.
		Enabled: func(ctx context.Context) bool { return opts.TrashSource != nil && upd.Enabled(ctx) },
	})
	if err := trashUpdates.Start(history.WithTrigger(context.Background(), history.Job(history.TriggerStartup, ""))); err != nil {
		panic("app: loading the stored TRaSH snapshot: " + err.Error())
	}
	reqs := requests.New(requests.Deps{
		Store: st, Clock: opts.Clock, Library: lib, Profiles: profs, RootFolders: roots, Slots: slotSvc,
		Meta: meta, TVDB: tvdb, Grabs: acq,
	})
	reps := reports.New(reports.Deps{Store: st, Clock: opts.Clock, Library: lib, Acquire: acq})
	refresher := jobs.NewRefresher(jobs.RefresherDeps{
		Library: lib, Grabs: acq, Meta: meta, TVDB: tvdb, Renamer: imp, State: appSettings,
		Primary: func(ctx context.Context) (string, error) {
			region, _, err := profs.Region(ctx)
			return string(region.Primary), err
		},
		Posters: posters, History: hist, Health: healthSvc, Clock: opts.Clock, Logger: opts.Logger,
	})
	watchAhead := watchahead.New(watchahead.Deps{
		Store: st, Clock: opts.Clock, Instances: pluginInstances, Requests: reqs, Library: lib, History: hist, Logger: opts.Logger,
		Config: func(ctx context.Context) (watchahead.Config, error) {
			names, err := api.LoadWatchAhead(ctx, appSettings)
			return watchahead.Config{Instances: names}, err
		},
	})
	upd = updates.New(updates.Deps{Settings: appSettings, Health: healthSvc, Version: opts.Version, APIBase: opts.GitHubAPI, Clock: opts.Clock})
	runner := jobs.Standard(jobs.Deps{
		Refresher: refresher, Updates: upd, Acquire: acq, Library: lib, History: hist, LastRun: appSettings,
		Sessions:      func(ctx context.Context) error { _, err := api.PruneSessions(ctx, st, opts.Clock()); return err },
		FolderChanges: folderFeed.Prune,
		Health:        healthSvc, Marks: newPlexMarks(st, reqs, appSettings, pluginInstances, opts.Clock, opts.Logger), Importer: imp, ImportSource: acq, Trash: trashUpdates, Clock: opts.Clock, Logger: opts.Logger,
		WatchAhead: watchAhead,
	})

	deps := api.Deps{
		Plugins: pluginInstances, Profiles: profs, Slots: slotSvc, Presets: presets.New(st, profs, slotSvc), RootFolders: roots, Settings: settingsTx{roots, profs, trash, pause, disp}, Display: disp, Pause: pause, Updates: upd,
		Library: lib, Acquire: acq, Requests: reqs, Reports: reps, Adoption: adoption, Cleanup: cleanup, Remover: remover, SlotRenames: slotRenamer, Imports: imp, Files: imp, FolderChanges: folderFeed,
		Jobs: runner, Refresher: refresher, Indexers: indexerHost, Health: healthSvc, History: hist, Scoring: live, Trash: trashAPI{trash, trashUpdates}, Keys: keys,
		Meta: meta, TVDB: tvdb, Bridge: &metadata.Bridge{Meta: meta, TVDB: tvdb, Log: opts.Logger}, Posters: posters, PlexTV: plexTV,
	}
	watchlistSync := watchlist.New(watchlist.Deps{Store: st, TV: plexTV, Host: api.NewWatchlistHost(opts.Options, deps), Clock: opts.Clock, Logger: opts.Logger})
	trashUpdates.OnRequest(func() { runner.Kick(jobs.Trash) })
	runner.Add(jobs.WatchlistLoop(watchlistSync.Run))
	runner.Add(jobs.BackupLoop(opts.Clock, func() time.Time { return newestScheduledBackup(st) }, func(ctx context.Context) error {
		_, err := st.Backup(ctx, store.ScheduledBackups)
		return err
	}))
	runner.UseRunLog(jobs.NewStoreRunLog(st))
	handler := api.New(opts.Options, deps)
	return &App{Handler: handler, Jobs: runner, Health: healthSvc, mediaRefresh: mediaRefresh, slotRenamer: slotRenamer, declarer: declarer{
		file: opts.ConfigFile, api: api.NewDeclared(opts.Options, deps),
		profiles: profs, slots: slotSvc, roots: roots, display: disp, updates: upd, trash: trashUpdates, plugins: pluginInstances, log: opts.Logger,
	}}
}

// settingsTx lets PATCH /settings write the settings of several modules in one transaction.
type settingsTx struct {
	roots *rootfolders.Service
	profs *profiles.Service
	trash *trashsync.Service
	pause *acquire.Pause
	disp  *display.Service
}

func (s settingsTx) InTx(tx *sql.Tx) api.SettingsWriter {
	return settingsWriter{roots: s.roots.InTx(tx), profs: s.profs.InTx(tx), trash: s.trash.InTx(tx), pause: s.pause.InTx(tx), disp: s.disp.InTx(tx)}
}

type settingsWriter struct {
	roots *rootfolders.Service
	profs *profiles.Service
	trash *trashsync.Service
	pause *acquire.Pause
	disp  *display.Service
}

func (w settingsWriter) SetDisplay(ctx context.Context, p display.Patch) (display.Display, error) {
	return w.disp.Set(ctx, p)
}

func (w settingsWriter) SetGrabsPaused(ctx context.Context, on bool) error {
	return w.pause.SetPaused(ctx, on)
}

func (w settingsWriter) SetRootFolders(ctx context.Context, p rootfolders.Patch) (rootfolders.Folders, error) {
	return w.roots.Set(ctx, p)
}

func (w settingsWriter) SetRegion(ctx context.Context, p profiles.RegionPatch) (profiles.Region, error) {
	return w.profs.SetRegion(ctx, p)
}

func (w settingsWriter) RestoreRegion(ctx context.Context, before profiles.Region, saved bool) error {
	return w.profs.RestoreRegion(ctx, before, saved)
}

func (w settingsWriter) SetTrashAutoUpdate(ctx context.Context, on bool) error {
	return w.trash.SetAutoUpdate(ctx, on)
}

// trashAPI is what the API sees of TRaSH: the status and switch from trashsync,
// the updates from jobs.
type trashAPI struct {
	*trashsync.Service
	*jobs.TrashUpdates
}

// newestScheduledBackup is when the newest scheduled database backup was taken; zero for none.
func newestScheduledBackup(st *store.Store) time.Time {
	for _, f := range st.Backups() {
		if f.Scheduled {
			return f.At
		}
	}
	return time.Time{}
}
