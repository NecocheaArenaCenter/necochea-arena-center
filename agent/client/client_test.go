package client

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

const testToken = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func TestHeartbeat(t *testing.T) {
	req := protocol.HeartbeatRequest{
		AgentID:       "DarioPC",
		Hostname:      "NAC-PC-A1",
		IP:            "192.168.1.8",
		State:         protocol.StateIdle,
		AgentMode:     protocol.AgentModeTray,
		Version:       "0.1.0",
		UptimeSeconds: 12,
		Locked:        false,
	}

	var gotAuth, gotMethod, gotPath, gotContentType string
	var gotBody map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotMethod = r.Method
		gotPath = r.URL.Path
		gotContentType = r.Header.Get("Content-Type")
		data, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(data, &gotBody)
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"ok":true,"server_time":"2026-12-06T18:00:00-03:00","online_timeout_seconds":15,"commands":[{"command_id":"cmd_0123456789abcdef0123456789abcdef","type":"ping","payload":{},"issued_at":"now","idempotency_key":"k","attempts":1}]}`)
	}))
	defer server.Close()

	c := New(server.URL+"/", testToken, "DarioPC")
	resp, err := c.Heartbeat(context.Background(), req)
	if err != nil {
		t.Fatalf("Heartbeat: %v", err)
	}
	if gotAuth != "Bearer "+testToken {
		t.Errorf("Authorization = %q", gotAuth)
	}
	if gotMethod != http.MethodPost || gotPath != "/agent/heartbeat" {
		t.Errorf("request = %s %s", gotMethod, gotPath)
	}
	if gotContentType != "application/json" {
		t.Errorf("Content-Type = %q", gotContentType)
	}
	if len(gotBody) != 8 {
		t.Errorf("heartbeat body has %d keys: %v", len(gotBody), gotBody)
	}
	if gotBody["agent_id"] != "DarioPC" || gotBody["agent_mode"] != "tray" {
		t.Errorf("body = %v", gotBody)
	}
	if locked, ok := gotBody["locked"].(bool); !ok || locked {
		t.Errorf("locked = %v, want false", gotBody["locked"])
	}
	if !resp.OK || resp.OnlineTimeoutSeconds != 15 || len(resp.Commands) != 1 {
		t.Errorf("response = %+v", resp)
	}
	if resp.Commands[0].CommandID != "cmd_0123456789abcdef0123456789abcdef" {
		t.Errorf("command = %+v", resp.Commands[0])
	}
}

func TestAck(t *testing.T) {
	var gotPath, gotAuth string
	var gotBody protocol.AckRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		data, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(data, &gotBody)
		io.WriteString(w, `{"ok":true,"command":{"command_id":"cmd_abc"}}`)
	}))
	defer server.Close()

	c := New(server.URL, testToken, "DarioPC")
	err := c.Ack(context.Background(), "cmd_abc", protocol.AckRequest{
		Status: protocol.AckAcked,
		Detail: "pong",
	})
	if err != nil {
		t.Fatalf("Ack: %v", err)
	}
	if gotPath != "/agent/commands/cmd_abc/ack" {
		t.Errorf("path = %q", gotPath)
	}
	if gotAuth != "Bearer "+testToken {
		t.Errorf("Authorization = %q", gotAuth)
	}
	if gotBody.AgentID != "DarioPC" || gotBody.Status != "acked" || gotBody.Detail != "pong" {
		t.Errorf("ack body = %+v", gotBody)
	}
}

func TestAckRequiresCommandID(t *testing.T) {
	c := New("http://127.0.0.1:1", testToken, "DarioPC")
	if err := c.Ack(context.Background(), "", protocol.AckRequest{Status: "acked"}); err == nil {
		t.Fatal("Ack with empty id = nil, want error")
	}
}

func TestAckEscapesCommandID(t *testing.T) {
	var gotPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.EscapedPath()
		io.WriteString(w, `{"ok":true}`)
	}))
	defer server.Close()

	c := New(server.URL, testToken, "DarioPC")
	if err := c.Ack(context.Background(), "cmd/a b", protocol.AckRequest{Status: "acked"}); err != nil {
		t.Fatalf("Ack: %v", err)
	}
	want := "/agent/commands/cmd%2Fa%20b/ack"
	if gotPath != want {
		t.Errorf("path = %q, want %q", gotPath, want)
	}
}

func TestUnauthorized(t *testing.T) {
	for _, code := range []int{http.StatusUnauthorized, http.StatusForbidden} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(code)
			io.WriteString(w, `{"error":"nope"}`)
		}))
		c := New(server.URL, testToken, "DarioPC")
		_, err := c.Heartbeat(context.Background(), protocol.HeartbeatRequest{})
		server.Close()
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("status %d: error = %v, want ErrUnauthorized", code, err)
		}
		if strings.Contains(err.Error(), testToken) {
			t.Fatalf("error leaks token: %v", err)
		}
	}
}

func TestServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()

	c := New(server.URL, testToken, "DarioPC")
	_, err := c.Heartbeat(context.Background(), protocol.HeartbeatRequest{})
	var statusErr *StatusError
	if !errors.As(err, &statusErr) {
		t.Fatalf("error = %v, want StatusError", err)
	}
	if statusErr.StatusCode != http.StatusInternalServerError {
		t.Errorf("status = %d", statusErr.StatusCode)
	}
	if errors.Is(err, ErrUnauthorized) {
		t.Errorf("500 must not be ErrUnauthorized")
	}
}

func TestHealth(t *testing.T) {
	var gotAuth string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if r.Method != http.MethodGet || r.URL.Path != "/agent/health" {
			t.Errorf("request = %s %s", r.Method, r.URL.Path)
		}
		io.WriteString(w, `{"ok":true}`)
	}))
	defer server.Close()

	c := New(server.URL, testToken, "DarioPC")
	if err := c.Health(context.Background()); err != nil {
		t.Fatalf("Health: %v", err)
	}
	if gotAuth != "" {
		t.Errorf("health must not send Authorization, got %q", gotAuth)
	}
}

func TestNetworkError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	url := server.URL
	server.Close()

	c := New(url, testToken, "DarioPC")
	if _, err := c.Heartbeat(context.Background(), protocol.HeartbeatRequest{}); err == nil {
		t.Fatal("Heartbeat to closed server = nil, want error")
	}
}

func TestTransportConfiguration(t *testing.T) {
	c := New("http://192.168.1.6:3100/", testToken, "DarioPC")
	transport, ok := c.http.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport = %T", c.http.Transport)
	}
	if transport.Proxy != nil {
		t.Errorf("Proxy is set, want nil")
	}
	if transport.MaxIdleConnsPerHost != 1 {
		t.Errorf("MaxIdleConnsPerHost = %d, want 1", transport.MaxIdleConnsPerHost)
	}
	if c.baseURL != "http://192.168.1.6:3100" {
		t.Errorf("baseURL = %q", c.baseURL)
	}
}

func TestEmptyResponseIsError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer server.Close()

	c := New(server.URL, testToken, "DarioPC")
	if _, err := c.Heartbeat(context.Background(), protocol.HeartbeatRequest{}); err == nil {
		t.Fatal("empty response = nil, want error")
	}
}
