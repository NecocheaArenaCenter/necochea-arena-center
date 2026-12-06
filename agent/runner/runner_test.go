package runner

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/client"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/commands"
	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

type fakeSnapshot struct {
	mu   sync.Mutex
	snap protocol.OverlaySnapshot
}

func (f *fakeSnapshot) Snapshot() protocol.OverlaySnapshot {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.snap
}

type fakeClient struct {
	mu        sync.Mutex
	heartbeat func(context.Context, protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error)
	ack       func(context.Context, string, protocol.AckRequest) error
	beats     []protocol.HeartbeatRequest
	acks      []protocol.AckRequest
	ackIDs    []string
}

func (f *fakeClient) Heartbeat(ctx context.Context, req protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
	f.mu.Lock()
	f.beats = append(f.beats, req)
	f.mu.Unlock()
	return f.heartbeat(ctx, req)
}

func (f *fakeClient) Ack(ctx context.Context, commandID string, ack protocol.AckRequest) error {
	f.mu.Lock()
	f.ackIDs = append(f.ackIDs, commandID)
	f.acks = append(f.acks, ack)
	f.mu.Unlock()
	return f.ack(ctx, commandID, ack)
}

func (f *fakeClient) beatCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.beats)
}

func (f *fakeClient) ackCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.acks)
}

type fakeDispatcher struct {
	mu       sync.Mutex
	commands []protocol.Command
}

func (f *fakeDispatcher) Handle(ctx context.Context, cmd protocol.Command, ack commands.AckFunc) error {
	f.mu.Lock()
	f.commands = append(f.commands, cmd)
	f.mu.Unlock()
	return ack(ctx, protocol.AckRequest{AgentID: "DarioPC", Status: protocol.AckAcked, Detail: "ok"})
}

func (f *fakeDispatcher) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.commands)
}

type statusRecorder struct {
	mu       sync.Mutex
	statuses []string
}

func (s *statusRecorder) SetStatus(status string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.statuses = append(s.statuses, status)
}

func (s *statusRecorder) all() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.statuses))
	copy(out, s.statuses)
	return out
}

func TestBuildState(t *testing.T) {
	tests := []struct {
		name        string
		snap        protocol.OverlaySnapshot
		uptime      time.Duration
		wantState   string
		wantLocked  bool
		wantSeconds int64
	}{
		{name: "idle", snap: protocol.OverlaySnapshot{State: protocol.StateIdle}, uptime: 90 * time.Second, wantState: protocol.StateIdle, wantSeconds: 90},
		{name: "locked", snap: protocol.OverlaySnapshot{State: protocol.StateLocked, Locked: true}, uptime: 1500 * time.Millisecond, wantState: protocol.StateLocked, wantLocked: true, wantSeconds: 1},
		{name: "warning while locked", snap: protocol.OverlaySnapshot{State: protocol.StateWarning, Locked: true}, uptime: 5 * time.Second, wantState: protocol.StateWarning, wantLocked: true, wantSeconds: 5},
		{name: "rebooting", snap: protocol.OverlaySnapshot{State: protocol.StateRebooting}, uptime: 0, wantState: protocol.StateRebooting},
		{name: "unknown falls back to idle", snap: protocol.OverlaySnapshot{State: "nope"}, uptime: 2 * time.Second, wantState: protocol.StateIdle, wantSeconds: 2},
		{name: "negative uptime clamps", snap: protocol.OverlaySnapshot{State: protocol.StateIdle}, uptime: -time.Second, wantState: protocol.StateIdle},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := BuildState("DarioPC", "NAC-PC-A1", "192.168.1.8", tc.snap, "0.1.0", tc.uptime)
			if got.AgentID != "DarioPC" || got.Hostname != "NAC-PC-A1" || got.IP != "192.168.1.8" {
				t.Errorf("identity fields = %+v", got)
			}
			if got.State != tc.wantState {
				t.Errorf("State = %q, want %q", got.State, tc.wantState)
			}
			if got.Locked != tc.wantLocked {
				t.Errorf("Locked = %t, want %t", got.Locked, tc.wantLocked)
			}
			if got.UptimeSeconds != tc.wantSeconds {
				t.Errorf("UptimeSeconds = %d, want %d", got.UptimeSeconds, tc.wantSeconds)
			}
			if got.AgentMode != protocol.AgentModeTray {
				t.Errorf("AgentMode = %q", got.AgentMode)
			}
			if got.Version != "0.1.0" {
				t.Errorf("Version = %q", got.Version)
			}
		})
	}
}

func TestRunnerHeartbeatDispatchAndAck(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	clientFake := &fakeClient{}
	clientFake.heartbeat = func(_ context.Context, _ protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
		if clientFake.beatCount() == 1 {
			return protocol.HeartbeatResponse{
				OK: true,
				Commands: []protocol.Command{
					{CommandID: "cmd_ping", Type: protocol.CommandPing},
				},
			}, nil
		}
		cancel()
		return protocol.HeartbeatResponse{}, context.Canceled
	}
	clientFake.ack = func(context.Context, string, protocol.AckRequest) error { return nil }

	dispatcher := &fakeDispatcher{}
	status := &statusRecorder{}
	overlay := &fakeSnapshot{snap: protocol.OverlaySnapshot{State: protocol.StateLocked, Locked: true}}

	r := New(Options{
		AgentID:    "DarioPC",
		Version:    "0.1.0",
		Hostname:   "NAC-PC-A1",
		AdminURL:   "http://192.168.1.6:3100",
		Interval:   10 * time.Millisecond,
		Client:     clientFake,
		Overlay:    overlay,
		Dispatcher: dispatcher,
		Status:     status,
	})
	r.localIP = func() string { return "192.168.1.8" }
	var waits []time.Duration
	r.wait = func(ctx context.Context, d time.Duration) error {
		waits = append(waits, d)
		return nil
	}

	r.Run(ctx)

	if clientFake.beatCount() != 2 {
		t.Fatalf("heartbeats = %d, want 2", clientFake.beatCount())
	}
	first := clientFake.beats[0]
	if first.AgentID != "DarioPC" || first.Hostname != "NAC-PC-A1" || first.IP != "192.168.1.8" {
		t.Errorf("heartbeat identity = %+v", first)
	}
	if first.State != protocol.StateLocked || !first.Locked {
		t.Errorf("heartbeat state = %q locked=%t", first.State, first.Locked)
	}
	if first.AgentMode != protocol.AgentModeTray || first.Version != "0.1.0" {
		t.Errorf("heartbeat mode/version = %+v", first)
	}
	if dispatcher.count() != 1 {
		t.Errorf("dispatched %d commands, want 1", dispatcher.count())
	}
	if clientFake.ackCount() != 1 || clientFake.ackIDs[0] != "cmd_ping" {
		t.Errorf("acks = %v", clientFake.ackIDs)
	}
	if len(waits) == 0 || waits[0] != 10*time.Millisecond {
		t.Errorf("waits = %v", waits)
	}
	statuses := status.all()
	if len(statuses) == 0 || statuses[0] != "en línea" {
		t.Errorf("statuses = %v, want first status en línea", statuses)
	}
}

func TestRunnerUnauthorizedWaits60Seconds(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	clientFake := &fakeClient{}
	clientFake.heartbeat = func(context.Context, protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
		return protocol.HeartbeatResponse{}, client.ErrUnauthorized
	}
	clientFake.ack = func(context.Context, string, protocol.AckRequest) error { return nil }

	status := &statusRecorder{}
	r := New(Options{
		AgentID:    "DarioPC",
		AdminURL:   "http://192.168.1.6:3100",
		Interval:   time.Second,
		Client:     clientFake,
		Overlay:    &fakeSnapshot{},
		Dispatcher: &fakeDispatcher{},
		Status:     status,
	})
	r.wait = func(ctx context.Context, d time.Duration) error {
		if d != defaultUnauthorizedDelay {
			t.Errorf("wait = %v, want %v", d, defaultUnauthorizedDelay)
		}
		cancel()
		return ctx.Err()
	}

	r.Run(ctx)

	if clientFake.beatCount() != 1 {
		t.Errorf("heartbeats = %d, want 1 before 60s wait", clientFake.beatCount())
	}
	statuses := status.all()
	if len(statuses) != 1 || statuses[0] != "no autorizado" {
		t.Errorf("statuses = %v", statuses)
	}
}

func TestRunnerBackoffSequence(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	clientFake := &fakeClient{}
	clientFake.heartbeat = func(context.Context, protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
		return protocol.HeartbeatResponse{}, errors.New("network down")
	}
	clientFake.ack = func(context.Context, string, protocol.AckRequest) error { return nil }

	status := &statusRecorder{}
	r := New(Options{
		AgentID:    "DarioPC",
		AdminURL:   "http://192.168.1.6:3100",
		Interval:   time.Second,
		Client:     clientFake,
		Overlay:    &fakeSnapshot{},
		Dispatcher: &fakeDispatcher{},
		Status:     status,
	})
	var delays []time.Duration
	r.wait = func(ctx context.Context, d time.Duration) error {
		delays = append(delays, d)
		if len(delays) == 7 {
			cancel()
		}
		return nil
	}

	r.Run(ctx)

	want := []time.Duration{1 * time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second, 30 * time.Second}
	if len(delays) != len(want) {
		t.Fatalf("delays = %v, want %v", delays, want)
	}
	for i := range want {
		if delays[i] != want[i] {
			t.Errorf("delay[%d] = %v, want %v", i, delays[i], want[i])
		}
	}
	statuses := status.all()
	if len(statuses) != len(want) {
		t.Errorf("status updates = %d, want %d", len(statuses), len(want))
	}
	for _, s := range statuses {
		if s != "offline" {
			t.Errorf("status = %q, want offline", s)
			break
		}
	}
}

func TestRunnerBackoffResetsAfterSuccess(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	clientFake := &fakeClient{}
	var calls int
	clientFake.heartbeat = func(context.Context, protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
		calls++
		switch calls {
		case 1, 3:
			return protocol.HeartbeatResponse{}, errors.New("network down")
		default:
			return protocol.HeartbeatResponse{OK: true}, nil
		}
	}
	clientFake.ack = func(context.Context, string, protocol.AckRequest) error { return nil }

	r := New(Options{
		AgentID:    "DarioPC",
		AdminURL:   "http://192.168.1.6:3100",
		Interval:   7 * time.Second,
		Client:     clientFake,
		Overlay:    &fakeSnapshot{},
		Dispatcher: &fakeDispatcher{},
	})
	var delays []time.Duration
	r.wait = func(ctx context.Context, d time.Duration) error {
		delays = append(delays, d)
		if len(delays) == 4 {
			cancel()
			return ctx.Err()
		}
		return nil
	}

	r.Run(ctx)

	want := []time.Duration{1 * time.Second, 7 * time.Second, 1 * time.Second, 7 * time.Second}
	if len(delays) != len(want) {
		t.Fatalf("delays = %v, want %v", delays, want)
	}
	for i := range want {
		if delays[i] != want[i] {
			t.Errorf("delay[%d] = %v, want %v", i, delays[i], want[i])
		}
	}
}
