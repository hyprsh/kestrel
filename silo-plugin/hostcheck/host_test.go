// Package hostcheck runs the compiled plugin under the Go host Silo runs:
// hashicorp/go-plugin with the Silo plugin SDK, set up as silo-server's
// internal/pluginhost does it. PLUGIN_BINARY names the plugin.
package hostcheck

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	pluginv1 "github.com/Silo-Server/silo-plugin-sdk/pkg/pluginproto/silo/plugin/v1"
	sdkruntime "github.com/Silo-Server/silo-plugin-sdk/pkg/pluginsdk/runtime"
	"github.com/hashicorp/go-hclog"
	"github.com/hashicorp/go-plugin"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// socketDir is a directory short enough to hold a unix socket: macOS caps the
// path near 100 bytes, and t.TempDir is already longer than that there.
func socketDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "ks")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func TestSiloHostRunsThePlugin(t *testing.T) {
	binary, err := filepath.Abs(os.Getenv("PLUGIN_BINARY"))
	if err != nil || os.Getenv("PLUGIN_BINARY") == "" {
		t.Fatal("PLUGIN_BINARY must name the compiled plugin")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	// Silo reads the manifest at install time by running the binary.
	probe := exec.CommandContext(ctx, binary, "manifest")
	probe.Env = []string{}
	out, err := probe.Output()
	if err != nil {
		t.Fatalf("manifest: %v", err)
	}
	installed := &pluginv1.PluginManifest{}
	if err := protojson.Unmarshal(out, installed); err != nil {
		t.Fatalf("manifest: %v", err)
	}

	var log lockedBuffer
	sockets := socketDir(t)
	command := exec.Command(binary)
	// Silo passes almost none of its environment on. TMPDIR is set only so the
	// test can see the socket go.
	command.Env = []string{"TMPDIR=" + sockets}
	started := time.Now()
	process := plugin.NewClient(&plugin.ClientConfig{
		HandshakeConfig:  sdkruntime.HandshakeConfig(),
		AllowedProtocols: []plugin.Protocol{plugin.ProtocolGRPC},
		Cmd:              command,
		SkipHostEnv:      true,
		Plugins:          sdkruntime.DefaultPluginSet(sdkruntime.CapabilityServers{}),
		Logger:           hclog.New(&hclog.LoggerOptions{Output: &log, Level: hclog.Debug}),
		Stderr:           &log,
		SyncStdout:       &log,
		SyncStderr:       &log,
	})
	defer process.Kill()
	defer func() {
		if t.Failed() {
			t.Log(log.String())
		}
	}()

	protocol, err := process.Client()
	if err != nil {
		t.Fatalf("handshake: %v", err)
	}
	raw, err := protocol.Dispense(sdkruntime.PluginSetName)
	if err != nil {
		t.Fatalf("dispense: %v", err)
	}
	client := raw.(*sdkruntime.Client)

	// The RuntimeHost stream, bound before the first call as Silo does.
	stream := client.Broker().NextId()
	go client.Broker().AcceptAndServe(stream, func(opts []grpc.ServerOption) *grpc.Server {
		server := grpc.NewServer(opts...)
		pluginv1.RegisterRuntimeHostServer(server, pluginv1.UnimplementedRuntimeHostServer{})
		return server
	})
	if _, err := client.Runtime().BindHostBroker(ctx, &pluginv1.BindHostBrokerRequest{BrokerId: stream}); err != nil {
		t.Fatalf("BindHostBroker: %v", err)
	}
	t.Logf("start to first answer: %s", time.Since(started))

	live, err := client.Runtime().GetManifest(ctx, &pluginv1.GetManifestRequest{})
	if err != nil {
		t.Fatalf("GetManifest: %v", err)
	}
	if !proto.Equal(installed, live.GetManifest()) {
		t.Fatal("the running plugin's manifest differs from the installed one")
	}
	if _, err := client.Runtime().Configure(ctx, &pluginv1.ConfigureRequest{}); err != nil {
		t.Fatalf("Configure: %v", err)
	}
	if err := protocol.Ping(); err != nil {
		t.Fatalf("health: %v", err)
	}
	health := grpc_health_v1.NewHealthClient(client.Conn())
	if _, err := health.Check(ctx, &grpc_health_v1.HealthCheckRequest{Service: plugin.GRPCServiceName}); err != nil {
		t.Fatalf("health: %v", err)
	}

	// 25 MB of answers at once, past Bun's default session memory cap of 10 MB,
	// which the plugin raises. Silo itself asks far less: see the README, also
	// for why this is not heavier. The message names Kestrel's version, so a
	// long version makes a large answer.
	big := strings.Repeat("k", 256<<10)
	// The folder changes of one poll, past the largest answer Silo sees from
	// this plugin (10,000 paths, about 2 MB).
	var feed []string
	for i := range 20000 {
		feed = append(feed, fmt.Sprintf(`{"path":"/media/movies/%0200d","kind":"created","at":"2026-01-01T00:00:00Z"}`, i))
	}
	kestrel := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Api-Key") != "key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/v2/system":
			_, _ = fmt.Fprintf(w, `{"version":%q,"api_major":2}`, big)
		case "/api/v2/folder-changes":
			_, _ = fmt.Fprintf(w, `{"changes":[%s],"next_marker":"next","expired":false,"more":false}`, strings.Join(feed, ","))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer kestrel.Close()
	// A burst can slip through, so forty.
	for range 40 {
		var calls sync.WaitGroup
		var failed atomic.Pointer[string]
		for range 100 {
			calls.Go(func() {
				answer, err := client.RequestRouter().TestConnection(ctx, &pluginv1.TestConnectionRequest{
					Connection: &pluginv1.RouterConnection{BaseUrl: kestrel.URL, ApiKey: "key"},
				})
				if err != nil || !answer.GetOk() || answer.GetMessage() != "Connected to Kestrel "+big {
					why := fmt.Sprintf("ok=%v len=%d err=%v", answer.GetOk(), len(answer.GetMessage()), err)
					failed.Store(&why)
				}
			})
		}
		calls.Wait()
		if why := failed.Load(); why != nil {
			t.Fatalf("RequestRouter.TestConnection: %s", *why)
		}
	}

	// A large request, too.
	changes, err := client.ScanSource().PollChanges(ctx, &pluginv1.PollChangesRequest{
		Connection:   &pluginv1.ResolvedConnection{BaseUrl: kestrel.URL, ApiKey: "key"},
		SourceConfig: map[string]string{"pad": strings.Repeat("m", 4<<20)},
	})
	if err != nil || changes.GetNextMarker() != "next" || len(changes.GetChanges()) != len(feed) ||
		changes.GetChanges()[0].GetScope() != pluginv1.ScanSourceChangeScope_SCAN_SOURCE_CHANGE_SCOPE_SUBTREE {
		t.Fatalf("ScanSource.PollChanges: %v", err)
	}

	// Errors keep their code and text.
	_, err = client.IssueTracker().GetIssues(ctx, &pluginv1.GetTrackerIssuesRequest{
		Connection: &pluginv1.TrackerConnection{},
	})
	if status.Code(err) != codes.Unknown || status.Convert(err).Message() != "base URL is required" {
		t.Fatalf("IssueTracker.GetIssues: %v", err)
	}
	// A method the plugin leaves out, which Silo tells apart from a failure.
	_, err = pluginv1.NewIssueTrackerMessagesClient(client.Conn()).PostMessage(ctx, &pluginv1.PostTrackerMessageRequest{})
	if status.Code(err) != codes.Unimplemented {
		t.Fatalf("IssueTrackerMessages.PostMessage: %v", err)
	}

	// Silo's idle stop: Kill asks the plugin to leave and waits two seconds.
	process.Kill()
	if state := command.ProcessState; state == nil || state.ExitCode() != 0 {
		t.Fatalf("the plugin did not leave by itself: %v", state)
	}
	if left, _ := os.ReadDir(sockets); len(left) != 0 {
		t.Fatalf("socket left behind: %v", left)
	}
	for _, bad := range []string{"failed to exit gracefully", "[ERROR]"} {
		if strings.Contains(log.String(), bad) {
			t.Errorf("host log holds %q", bad)
		}
	}
}

// Silo's other way of stopping a plugin, for a restart, an update or its own
// shutdown: close the connection, then kill at once. The plugin gets no time
// after its answer, so the socket has to be gone before it answers.
func TestSiloStopLeavesNoSocket(t *testing.T) {
	binary, err := filepath.Abs(os.Getenv("PLUGIN_BINARY"))
	if err != nil || os.Getenv("PLUGIN_BINARY") == "" {
		t.Fatal("PLUGIN_BINARY must name the compiled plugin")
	}
	sockets := socketDir(t)
	command := exec.Command(binary)
	command.Env = []string{"TMPDIR=" + sockets}
	process := plugin.NewClient(&plugin.ClientConfig{
		HandshakeConfig:  sdkruntime.HandshakeConfig(),
		AllowedProtocols: []plugin.Protocol{plugin.ProtocolGRPC},
		Cmd:              command,
		SkipHostEnv:      true,
		Plugins:          sdkruntime.DefaultPluginSet(sdkruntime.CapabilityServers{}),
		Logger:           hclog.NewNullLogger(),
	})
	defer process.Kill()

	protocol, err := process.Client()
	if err != nil {
		t.Fatalf("handshake: %v", err)
	}
	if err := protocol.Ping(); err != nil {
		t.Fatalf("health: %v", err)
	}
	_ = protocol.Close()
	process.Kill()
	if left, _ := os.ReadDir(sockets); len(left) != 0 {
		t.Fatalf("socket left behind: %v", left)
	}
}
