package api_test

import (
	"strings"
	"testing"

	"github.com/hyprsh/kestrel/internal/app"
	"github.com/hyprsh/kestrel/internal/plugin"
	mediaserver "github.com/hyprsh/kestrel/internal/plugin/mediaserver/v1"
	"github.com/hyprsh/kestrel/internal/plugin/mediaserver/v1/fake"
)

const siloToken = "silo-key"

type siloJSON struct {
	WatchAhead     bool    `json:"watch_ahead"`
	Instance       *string `json:"instance"`
	FromConfigFile bool    `json:"from_config_file"`
}

// silo is a media server of plugin id `silo`, as far as the settings go.
type silo struct{ *fake.Server }

func (silo) Describe() plugin.Manifest {
	m := fake.New("").Describe()
	m.ID = "silo"
	return m
}

// plexFake is a media server of plugin id `plex` for wrong-plugin validation.
type plexFake struct{ *fake.Server }

func (plexFake) Describe() plugin.Manifest {
	m := fake.New("").Describe()
	m.ID = "plex"
	return m
}

func registerMediaServers(t *testing.T, o *app.Options) {
	t.Helper()
	if o.Plugins == nil {
		o.Plugins = plugin.NewRegistry()
	}
	if err := o.Plugins.Register(mediaserver.Contract, silo{fake.New(siloToken)}); err != nil {
		t.Fatal(err)
	}
	if err := o.Plugins.Register(mediaserver.Contract, plexFake{fake.New("plex-key")}); err != nil {
		t.Fatal(err)
	}
}

func addMediaInstance(t *testing.T, b *browser, pluginID, name, token string) {
	t.Helper()
	body := `{"plugin_id":"` + pluginID + `","name":"` + name + `","config":{"token":"` + token + `"}}`
	if r := b.valid("POST", "/plugin-instances", body); r.Status != 201 {
		t.Fatalf("%s instance = %d %s", pluginID, r.Status, r.Body)
	}
}

func putSilo(t *testing.T, b *browser, body string) {
	t.Helper()
	if r := b.valid("PUT", "/settings/silo", body); r.Status != 200 {
		t.Fatalf("PUT /settings/silo = %d %s", r.Status, r.Body)
	}
}

func TestSiloSettingsAreOffUntilSavedAndAreReadBack(t *testing.T) {
	t.Parallel()
	in := newInstance(t, "", func(o *app.Options) { registerMediaServers(t, o) })
	b := in.setUp()
	addMediaInstance(t, b, "silo", "Silo", siloToken)

	got := decode[siloJSON](t, b.valid("GET", "/settings/silo", ""))
	if got.WatchAhead || got.Instance != nil || got.FromConfigFile {
		t.Fatalf("settings = %+v, want off and unset", got)
	}
	putSilo(t, b, `{"watch_ahead":true,"instance":" Silo "}`)
	got = decode[siloJSON](t, b.valid("GET", "/settings/silo", ""))
	if !got.WatchAhead || got.Instance == nil || *got.Instance != "Silo" {
		t.Fatalf("settings = %+v, want Watch-ahead on with the instance trimmed", got)
	}
	// An instance may be named while Watch-ahead is off, and none is needed then.
	putSilo(t, b, `{"watch_ahead":false,"instance":"Silo"}`)
	putSilo(t, b, `{"watch_ahead":false,"instance":null}`)
	if got = decode[siloJSON](t, b.valid("GET", "/settings/silo", "")); got.WatchAhead || got.Instance != nil {
		t.Errorf("settings = %+v, want off and unset", got)
	}
}

func TestSiloSettingsAreValidated(t *testing.T) {
	t.Parallel()
	in := newInstance(t, "", func(o *app.Options) { registerMediaServers(t, o) })
	b := in.setUp()
	addMediaInstance(t, b, "silo", "Silo", siloToken)
	addMediaInstance(t, b, "plex", "Plex", "plex-key")

	for _, c := range []struct{ name, body, code string }{
		{"Watch-ahead without an instance", `{"watch_ahead":true,"instance":null}`, "required"},
		{"Watch-ahead with a blank instance", `{"watch_ahead":true,"instance":"  "}`, "required"},
		{"an instance that does not exist", `{"watch_ahead":false,"instance":"Gone"}`, "not_found"},
		{"a Plex instance", `{"watch_ahead":true,"instance":"Plex"}`, "wrong_plugin"},
	} {
		r := b.valid("PUT", "/settings/silo", c.body)
		if r.Status != 422 || !strings.Contains(r.Body, `"field":"instance"`) || !strings.Contains(r.Body, `"code":"`+c.code+`"`) {
			t.Errorf("%s = %d %s, want 422 instance/%s", c.name, r.Status, r.Body, c.code)
		}
	}
	if got := decode[siloJSON](t, b.valid("GET", "/settings/silo", "")); got.WatchAhead || got.Instance != nil {
		t.Errorf("settings = %+v, want the rejected ones unsaved", got)
	}
	if r := b.valid("PUT", "/settings/silo", ""); r.Status != 400 && r.Status != 422 {
		t.Errorf("PUT without a body = %d", r.Status)
	}
}

func TestADeclaredSiloIsAppliedAndReadOnly(t *testing.T) {
	t.Parallel()
	in := newInstance(t, "", func(o *app.Options) { registerMediaServers(t, o) })

	// A declared section is checked against the instances the file declares.
	declared := `account:
  username: admin
  password_env: KESTREL_ADMIN_PASSWORD
plugin_instances:
  - name: Plex
    plugin_id: plex
    config:
      token_env: PLEX_TOKEN
  - name: Silo
    plugin_id: silo
    config:
      token_env: SILO_TOKEN
`
	if err := in.declare(declared+"silo:\n  watch_ahead: true\n  instance: Plex\n", "KESTREL_ADMIN_PASSWORD", "correct horse", "PLEX_TOKEN", "plex-key", "SILO_TOKEN", siloToken); err == nil || !strings.Contains(err.Error(), "silo.instance") {
		t.Fatalf("Silo naming a Plex instance: err = %v, want one naming silo.instance", err)
	}
	if err := in.declare(declared+"silo:\n  watch_ahead: true\n", "KESTREL_ADMIN_PASSWORD", "correct horse", "PLEX_TOKEN", "plex-key", "SILO_TOKEN", siloToken); err == nil || !strings.Contains(err.Error(), "silo.instance") {
		t.Fatalf("Watch-ahead without an instance: err = %v, want one naming silo.instance", err)
	}

	in.mustDeclare(declared+"silo:\n  watch_ahead: true\n  instance: Silo\n", "KESTREL_ADMIN_PASSWORD", "correct horse", "PLEX_TOKEN", "plex-key", "SILO_TOKEN", siloToken)
	b, r := in.loginAs("admin", "correct horse")
	if r.Status != 204 {
		t.Fatalf("login = %d %s", r.Status, r.Body)
	}
	got := decode[siloJSON](t, b.valid("GET", "/settings/silo", ""))
	if !got.WatchAhead || !got.FromConfigFile || got.Instance == nil || *got.Instance != "Silo" {
		t.Fatalf("settings = %+v", got)
	}
	in.conflictNamingTheFile("PUT /settings/silo", b.valid("PUT", "/settings/silo", `{"watch_ahead":false,"instance":null}`))

	// Leaving the section out hands it back to the UI, with what was declared kept.
	in.mustDeclare(declared, "KESTREL_ADMIN_PASSWORD", "correct horse", "PLEX_TOKEN", "plex-key", "SILO_TOKEN", siloToken)
	b, _ = in.loginAs("admin", "correct horse")
	if got = decode[siloJSON](t, b.valid("GET", "/settings/silo", "")); got.FromConfigFile || !got.WatchAhead {
		t.Errorf("after leaving the section out: %+v", got)
	}
	if r := b.valid("PUT", "/settings/silo", `{"watch_ahead":false,"instance":null}`); r.Status != 200 {
		t.Errorf("PUT once the file leaves it out = %d %s", r.Status, r.Body)
	}
}
