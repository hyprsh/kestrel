package api

import (
	"context"
	"database/sql"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/health"
	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/imports"
	"github.com/hyprsh/kestrel/internal/indexers"
	"github.com/hyprsh/kestrel/internal/jobs"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/plugin"
	"github.com/hyprsh/kestrel/internal/plugin/instances"
	"github.com/hyprsh/kestrel/internal/reports"
	"github.com/hyprsh/kestrel/internal/requests"
	"github.com/hyprsh/kestrel/internal/scoring"
	"github.com/hyprsh/kestrel/internal/scoring/profiles"
	"github.com/hyprsh/kestrel/internal/scoring/trashsync"
	"github.com/hyprsh/kestrel/internal/settings/display"
	"github.com/hyprsh/kestrel/internal/settings/rootfolders"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/slot/presets"
	"github.com/hyprsh/kestrel/internal/slot/slots"
	"github.com/hyprsh/kestrel/internal/updates"
)

// Deps are the modules the API calls, as the interfaces it needs from them.
// Something outside this package (internal/app, in the binary and in tests)
// builds the modules and hands them over, so the API holds no wiring.
type Deps struct {
	Plugins     PluginInstances
	Profiles    Profiles
	Slots       Slots
	Presets     Presets
	RootFolders RootFolders
	Settings    SettingsTx
	Display     Display
	Pause       GrabPause
	Updates     Updates
	Library     Library
	Acquire     Acquire
	Requests    Requests
	Reports     Reports
	Adoption    Adoption
	// SlotRenames are the background jobs renaming a Slot's files; nil shows none.
	SlotRenames SlotRenames
	Cleanup     Cleanup
	Remover     Remover
	Imports     Rescorer
	Files       TitleFiles
	// FolderChanges is the feed of settled Title folder changes.
	FolderChanges FolderChanges
	Jobs          Jobs
	Refresher     Refresher
	Indexers      IndexerStatus
	Health        Health
	History       History
	Scoring       Scoring
	Trash         Trash
	Keys          ProviderKeys
	Meta          metadata.Provider
	TVDB          metadata.TVDBProvider
	Bridge        Bridge
	Posters       Posters
	PlexTV        PlexTV
}

// PluginInstances is the plugin instance store.
type PluginInstances interface {
	Enabled(ctx context.Context, contract string) ([]instances.Instance, error)
	Resolve(ctx context.Context, pluginID string, instanceID int64, patch map[string]any, validate bool) (plugin.Plugin, plugin.Connection, error)
	List(ctx context.Context) ([]instances.Instance, error)
	Get(ctx context.Context, id int64) (instances.Instance, error)
	Update(ctx context.Context, id int64, patch instances.Patch) (instances.Instance, error)
	Registry() *plugin.Registry
	Public(i instances.Instance) (config map[string]any, secretsSet []string)
	Delete(ctx context.Context, id int64) error
	Create(ctx context.Context, in instances.New) (instances.Instance, error)
	Test(ctx context.Context, p plugin.Plugin, conn plugin.Connection, check bool) (plugin.TestResult, error)
	// Observe records the outcome of a call to an instance as its last check.
	Observe(ctx context.Context, id int64, err error)
}

// Slots are the library's Slots (ADR 0024).
type Slots interface {
	List(ctx context.Context) ([]slot.Record, error)
	Known(ctx context.Context, id slot.Slot) (bool, error)
	Create(ctx context.Context, in slots.Create) (slot.Record, error)
	// Change updates a Slot, or with dryRun only checks the rules, and says how many files a new label renames.
	Change(ctx context.Context, id slot.Slot, p slots.Patch, dryRun bool) (slot.Record, *int, error)
	Delete(ctx context.Context, id slot.Slot) error
	// OnChange sets what runs after any change to the Slots is saved, whoever made it.
	OnChange(f func())
}

// SlotRenames are the file renames running or waiting after a Slot's label changed.
type SlotRenames interface {
	Active(ctx context.Context) ([]imports.SlotRenameProgress, error)
}

// Presets are the setup wizard's Slot presets.
type Presets interface {
	// List is the presets on offer: none once the library holds a Version.
	List(ctx context.Context) ([]presets.Preset, error)
	// Apply replaces the Slots with a preset's and imports and enables its default Profiles, all or nothing.
	Apply(ctx context.Context, id presets.ID) ([]slot.Record, error)
}

// Profiles is the household's language settings and the Profiles.
type Profiles interface {
	Region(ctx context.Context) (profiles.Region, bool, error)
	List(ctx context.Context) ([]profiles.Profile, error)
	// CheckPrimary refuses a Primary Language that would leave an enabled Profile without a backing profile.
	CheckPrimary(ctx context.Context, primary profiles.Language) error
	// Suggestions lists the recipes the household can import; Import makes a Profile of one.
	Suggestions(ctx context.Context) ([]profiles.Suggestion, error)
	Import(ctx context.Context, r profiles.Recipe, name string) (profiles.Profile, error)
	Patch(ctx context.Context, key string, p profiles.Patch) (profiles.Profile, error)
	Create(ctx context.Context, name, copyKey string) (profiles.Profile, error)
	Delete(ctx context.Context, key string) error
	Versions(ctx context.Context, key string) ([]profiles.Version, error)
	BelowCutoff(ctx context.Context) (profiles.Cutoffs, error)
}

// RootFolders reads the Root folders.
type RootFolders interface {
	Get(ctx context.Context) (rootfolders.Folders, bool, error)
}

// Display reads the household-wide view defaults.
type Display interface {
	Get(ctx context.Context) (display.Display, error)
}

// SettingsTx opens the settings that PATCH /settings writes in one transaction.
type SettingsTx interface {
	InTx(tx *sql.Tx) SettingsWriter
}

// SettingsWriter writes settings through one transaction; the caller commits.
type SettingsWriter interface {
	SetRootFolders(ctx context.Context, p rootfolders.Patch) (rootfolders.Folders, error)
	SetRegion(ctx context.Context, p profiles.RegionPatch) (profiles.Region, error)
	// RestoreRegion puts back an earlier Region, and no stored one if it was never saved.
	RestoreRegion(ctx context.Context, before profiles.Region, saved bool) error
	SetTrashAutoUpdate(ctx context.Context, on bool) error
	SetGrabsPaused(ctx context.Context, on bool) error
	SetDisplay(ctx context.Context, p display.Patch) (display.Display, error)
}

// GrabPause reads the Pause Grabs switch.
type GrabPause interface {
	Paused(ctx context.Context) (bool, error)
	PausedSince(ctx context.Context) (time.Time, error)
}

// Updates is the GitHub update check.
type Updates interface {
	Enabled(ctx context.Context) bool
	Info(ctx context.Context) updates.Info
	SetEnabled(ctx context.Context, on bool) error
	Check(ctx context.Context) error
}

// Library is Titles, Versions, files and monitoring.
type Library interface {
	Get(ctx context.Context, id int64, view library.View) (library.Detail, error)
	InLibrary(ctx context.Context, kind library.Kind, tmdbIDs []int) (map[int]int64, error)
	GetVersion(ctx context.Context, id int64) (library.VersionRef, error)
	Names(ctx context.Context) ([]library.Named, error)
	Episodes(ctx context.Context, titleID int64, view library.View) ([]library.Episode, error)
	SetSeriesMonitor(ctx context.Context, id int64, mode library.Monitor) error
	SetSeriesMonitorOptions(ctx context.Context, id int64, newSeasons, specials *bool) error
	SetMovieMonitored(ctx context.Context, id int64, monitored bool) error
	SetMonitored(ctx context.Context, ids []int64, monitored bool, mode library.Monitor) ([]library.MonitorResult, error)
	SetSeasonMonitored(ctx context.Context, id int64, season int, monitored bool) error
	SetEpisodesMonitored(ctx context.Context, id int64, episodeIDs []int64, monitored bool) error
	SearchAllWanted(ctx context.Context) (int, error)
	SearchAfterPause(ctx context.Context, since time.Time) error
	SearchWanted(ctx context.Context, titleIDs []int64) (map[int64]int, error)
	RequestSearch(ctx context.Context, versionID int64) error
	// NextSearches is when each of a Title's Versions is next searched on its own.
	NextSearches(ctx context.Context, titleID int64) (map[int64]library.NextSearch, error)
	// NextSearchesOf is the same for a list of Versions, in one query.
	NextSearchesOf(ctx context.Context, versionIDs []int64) (map[int64]library.NextSearch, error)
	LongMissing(ctx context.Context, view library.View) ([]library.LongMissingItem, error)
	UpcomingWith(ctx context.Context, view library.View, from, to time.Time, opts library.UpcomingOptions) (library.Agenda, error)
	LoadAgenda(ctx context.Context) (*library.AgendaData, error)
	UpcomingFrom(ctx context.Context, data *library.AgendaData, view library.View, from, to time.Time, opts library.UpcomingOptions) (library.Agenda, error)
	RecentImports(ctx context.Context, n int) ([]library.RecentImport, error)
	FillTimes(ctx context.Context, view library.View, from, to time.Time) ([]library.Fill, error)
	CountRecentImports(ctx context.Context, now time.Time) (int, error)
	List(ctx context.Context, view library.View, f library.Filter) ([]library.Row, error)
	AddVersion(ctx context.Context, titleID int64, v library.VersionSpec) (int64, error)
	AddSeries(ctx context.Context, a library.AddSeries) (int64, error)
	AddMovie(ctx context.Context, a library.AddMovie) (int64, error)
}

// Acquire is search, Grabs and the Blocklist.
type Acquire interface {
	Cancel(ctx context.Context, id int64, blocklist bool) (acquire.Grab, error)
	Active(ctx context.Context) ([]acquire.Active, error)
	Unblock(ctx context.Context, id int64) error
	BlockRelease(ctx context.Context, versionID int64, releaseID, reason string) error
	Stalled(ctx context.Context) ([]acquire.StalledImport, error)
	Releases(ctx context.Context, versionID int64, scope library.Scope, fresh bool) (acquire.SearchResult, error)
	RetryStalled(ctx context.Context, reason string) (int, error)
	RetryImport(ctx context.Context, grabID int64) error
	LastFailures(ctx context.Context) (map[int64]string, error)
	GrabEpisodes(ctx context.Context, grabID int64) ([]int64, error)
	// LastSearches is what the last search of each of the Versions found.
	LastSearches(ctx context.Context, versionIDs []int64) (map[int64]acquire.LastSearch, error)
	// LastEpisodeSearches is what the last search of each episode of the Title's Versions found, per Version and episode.
	LastEpisodeSearches(ctx context.Context, titleID int64) (map[[2]int64]acquire.LastSearch, error)
	Grab(ctx context.Context, versionID int64, releaseID string, override bool) (acquire.Grab, error)
	GetGrab(ctx context.Context, id int64) (acquire.Grab, error)
	GrabFormats(ctx context.Context, grabID int64) ([]scoring.MatchedFormat, error)
	// Grabs lists Grabs newest first, for GET /grabs.
	Grabs(ctx context.Context, f acquire.GrabFilter) ([]acquire.Record, error)
	DiscardStalled(ctx context.Context, reason string) (int, error)
	Discard(ctx context.Context, grabID int64) error
	Blocklist(ctx context.Context, titleID int64) ([]acquire.Blocked, error)
	// StartSearch is Search now: it checks the scope, then searches in the background and calls finished with what it found.
	StartSearch(ctx context.Context, versionID int64, scope library.Scope, finished func(acquire.Finished)) error
	// StartUpgradeSearch is Search now for an Upgrade: the filled episodes within scope are searched for a better Release.
	// It reports false when nothing in scope can be upgraded, and then searches nothing; else it calls finished as StartSearch does.
	StartUpgradeSearch(ctx context.Context, versionID int64, scope library.Scope, finished func(acquire.Finished)) (bool, error)
	// BlockGrab puts a Grab's Release on the Blocklist (a deleted file's).
	BlockGrab(ctx context.Context, grabID int64, reason string) error
	// Original Offers: every one, a Title's by Version, and the two actions on one.
	Offers(ctx context.Context) ([]acquire.Offer, error)
	OffersOfTitle(ctx context.Context, titleID int64) (map[int64]acquire.Offer, error)
	AcceptOffer(ctx context.Context, versionID int64) (acquire.Accepted, error)
	DismissOffer(ctx context.Context, versionID int64) error
}

// Requests is Request records and their semantics.
// Reports are the problems reported with files (reports).
type Reports interface {
	Submit(ctx context.Context, in reports.Input) (reports.Report, bool, error)
	Get(ctx context.Context, id int64) (reports.Report, error)
	Find(ctx context.Context, source, ref string) (reports.Report, error)
	SetStatus(ctx context.Context, id int64, status reports.Status) (reports.Report, error)
	OpenOfTitle(ctx context.Context, titleID int64) ([]reports.Report, error)
}

type Requests interface {
	Submit(ctx context.Context, in requests.Input) (requests.Result, error)
	OriginsOf(ctx context.Context, titleID int64) ([]requests.Origin, error)
	List(ctx context.Context, f requests.Filter) ([]requests.Request, error)
	Count(ctx context.Context, f requests.Filter) (int, error)
	Get(ctx context.Context, id int64) (requests.Request, error)
	// MarkAsked, Quiet, DismissQuiet and End: a source that stopped asking about a Request (silo_silent.go).
	MarkAsked(ctx context.Context, source string, ids []int64) error
	Quiet(ctx context.Context, source string, cutoff time.Time) ([]requests.Quiet, error)
	DismissQuiet(ctx context.Context, id int64) error
	End(ctx context.Context, id int64) (requests.Request, error)
}

// Adoption takes over an existing on-disk library.
type Adoption interface {
	Get(ctx context.Context) (imports.Plan, error)
	// Progress is the plan's state without its rows, for the stream's every tick.
	Progress(ctx context.Context) (imports.Progress, error)
	Scan(ctx context.Context, roots []string) error
	Rows(ctx context.Context, f imports.Filter, o imports.FinalOutcome, offset, limit int) (imports.RowPage, error)
	PatchRow(ctx context.Context, id int64, p imports.RowPatch) (imports.Row, error)
	Bulk(ctx context.Context, req imports.BulkRequest) (imports.BulkResult, error)
	SetMonitor(ctx context.Context, m library.Monitor) error
	Discard(ctx context.Context) error
	Commit(ctx context.Context, revision int64, monitor library.Monitor) error
	Retry(ctx context.Context) error
	Reopen(ctx context.Context) error
}

// Cleanup deletes Unmanaged files.
type Cleanup interface {
	Run(ctx context.Context, previewID string, cats []imports.CleanupCategory, exclude []string) (imports.CleanupResult, error)
	Preview(ctx context.Context, titleIDs []int64) (imports.CleanupPreview, error)
}

// Remover deletes Versions and Titles.
type Remover interface {
	DeleteVersion(ctx context.Context, versionID int64, deleteFiles bool) error
	DeleteTitle(ctx context.Context, titleID int64, deleteFiles bool) error
}

// Rescorer moves a Version to another Profile and re-scores its stored file, and
// names the Custom Formats each file of a Title matches under its Profile.
type Rescorer interface {
	SwitchProfile(ctx context.Context, titleID, versionID int64, profile string) error
	Rescore(ctx context.Context, titleID, versionID int64, why string) error
	FileFormats(ctx context.Context, titleID int64) (map[int64][]scoring.MatchedFormat, error)
}

// TitleFiles moves a Title's files to another Root folder and deletes a
// Version's files, recording both in the Log.
type TitleFiles interface {
	Move(ctx context.Context, titleID int64, root string) (imports.Moved, error)
	DeleteFiles(ctx context.Context, versionID int64, scope library.Scope, blocklist bool) (imports.Deleted, error)
}

// FolderChanges is the folder-change feed behind GET /folder-changes.
type FolderChanges interface {
	Changes(ctx context.Context, marker string, limit int) (imports.FolderChanges, error)
}

// Jobs is the loop runner.
type Jobs interface {
	Kick(name string)
	Running() []jobs.Run
	// Search is the search pipeline, as the Search loop keeps it.
	Search() jobs.SearchStatus
	// Jobs lists the loops with their last pass and next due time.
	Jobs() []jobs.Job
}

// Refresher refreshes a Title from the metadata providers in the background.
type Refresher interface {
	Enqueue(id int64)
	SetFrozen(ctx context.Context, id int64, frozen bool) error
}

// IndexerStatus reports an indexer's budget.
type IndexerStatus interface {
	Status(indexerID int64, apiRequestsPerDay, grabsPerDay int, searchGap time.Duration) indexers.Status
}

// Health is Needs attention and the system status.
type Health interface {
	List(ctx context.Context) ([]health.Row, error)
	IndexerStates() map[int64]health.State
	Dismiss(ctx context.Context, id int64) error
	Disks(ctx context.Context) ([]health.Disk, error)
	ClientState() health.State
	Services(ctx context.Context) ([]health.ServiceState, error)
	// Clock is the last comparison of the server's clock with a time source; ok is false before the first.
	Clock() (health.ClockSample, bool)
	AddCheck(name string, c health.Check)
	ObserveMediaServer(ctx context.Context, ref health.Ref, f *health.Failure)
	ObserveDownloadClient(ctx context.Context, ref health.Ref, f *health.Failure)
	ObserveIndexer(ctx context.Context, ref health.Ref, f *health.Failure)
	Clear(ctx context.Context, key string) error
}

// History is the events log.
type History interface {
	Record(ctx context.Context, ev history.Event)
	List(ctx context.Context, f history.Filter) ([]history.Event, error)
	Last(ctx context.Context) (int64, error)
	After(ctx context.Context, id int64, limit int) ([]history.Event, error)
	Summary(ctx context.Context) (history.Summary, error)
	Histogram(ctx context.Context, bucket time.Duration, days int) ([]history.Bucket, error)
}

// Scoring is the live TRaSH snapshot.
type Scoring interface {
	Current() *scoring.Snapshot
}

// Trash is the TRaSH update service.
type Trash interface {
	// RequestUpdate asks the trash loop for an update pass; false when one is already waiting or running.
	RequestUpdate(ctx context.Context) bool
	Status(ctx context.Context) trashsync.Status
	// ChangeLanguage queues a Primary Language change for the trash loop's pass, which saves it and re-scores in one step.
	ChangeLanguage(ctx context.Context, c jobs.LanguageChange)
	// PendingLanguage is the Primary Language queued or being re-scored now.
	PendingLanguage() (string, bool)
	AutoUpdate(ctx context.Context) (bool, error)
}

// ProviderKeys is the UI's metadata provider key overrides.
type ProviderKeys interface {
	OverridesSet(ctx context.Context) (metadata.OverridesSet, error)
	// Origins says whether each provider runs on the user's own key or the project's.
	Origins(ctx context.Context) (metadata.Origins, error)
	SetOverrides(ctx context.Context, tmdb, tvdb *string) error
}

// Bridge maps TMDB series to TheTVDB ones.
type Bridge interface {
	Lookup(ctx context.Context, tmdbIDs []int) (map[int]metadata.Bridged, error)
}

// Posters is the poster cache.
type Posters interface {
	Ensure(ctx context.Context, kind metadata.Kind, tmdbID int, posterPath string) (string, error)
}
