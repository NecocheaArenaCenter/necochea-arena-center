package protocol

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestHeartbeatRequestJSON(t *testing.T) {
	req := HeartbeatRequest{
		AgentID:       "DarioPC",
		Hostname:      "NAC-PC-A1",
		IP:            "192.168.1.8",
		State:         StateLocked,
		AgentMode:     AgentModeTray,
		Version:       "0.1.0",
		UptimeSeconds: 42,
		Locked:        false,
	}
	data, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}

	var got map[string]any
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	wantKeys := []string{
		"agent_id", "hostname", "ip", "state", "agent_mode",
		"version", "uptime_seconds", "locked",
	}
	if len(got) != len(wantKeys) {
		t.Fatalf("got %d keys, want %d: %s", len(got), len(wantKeys), data)
	}
	for _, key := range wantKeys {
		if _, ok := got[key]; !ok {
			t.Errorf("missing key %q in %s", key, data)
		}
	}
	if got["locked"] != false {
		t.Errorf("locked = %v, want explicit false", got["locked"])
	}
	if got["state"] != StateLocked {
		t.Errorf("state = %v", got["state"])
	}
}

func TestHeartbeatResponseDecode(t *testing.T) {
	raw := `{
		"ok": true,
		"server_time": "2026-12-06T18:00:00-03:00",
		"online_timeout_seconds": 15,
		"commands": [{
			"command_id": "cmd_0123456789abcdef0123456789abcdef",
			"type": "warning",
			"payload": {"text": "Quedan 15 minutos", "seconds": 15},
			"issued_at": "2026-12-06T18:00:00-03:00",
			"idempotency_key": "warn-1",
			"attempts": 1
		}]
	}`
	var resp HeartbeatResponse
	if err := json.Unmarshal([]byte(raw), &resp); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if !resp.OK || resp.OnlineTimeoutSeconds != 15 || len(resp.Commands) != 1 {
		t.Fatalf("unexpected response: %+v", resp)
	}
	payload, err := ParseWarning(resp.Commands[0].Payload)
	if err != nil {
		t.Fatalf("ParseWarning: %v", err)
	}
	if payload.Text != "Quedan 15 minutos" || payload.Seconds != 15 {
		t.Errorf("payload = %+v", payload)
	}
}

func TestAckRequestJSON(t *testing.T) {
	data, err := json.Marshal(AckRequest{AgentID: "DarioPC", Status: AckAcked})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	var got map[string]any
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if len(got) != 2 {
		t.Errorf("acked ack should omit detail/error: %s", data)
	}
	if got["status"] != AckAcked {
		t.Errorf("status = %v", got["status"])
	}

	data, err = json.Marshal(AckRequest{AgentID: "DarioPC", Status: AckFailed, Error: ErrCodeInvalidPayload})
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if got["error"] != ErrCodeInvalidPayload {
		t.Errorf("error = %v", got["error"])
	}
}

func TestParseWarning(t *testing.T) {
	tests := []struct {
		name    string
		raw     string
		wantErr bool
	}{
		{name: "valid", raw: `{"text":"Quedan 5 minutos","seconds":5}`},
		{name: "valid with spaces", raw: `{"text":"  aviso  ","seconds":60}`},
		{name: "valid max seconds", raw: `{"text":"dos minutos","seconds":120}`},
		{name: "empty", raw: ``, wantErr: true},
		{name: "null", raw: `null`, wantErr: true},
		{name: "malformed", raw: `{"text":`, wantErr: true},
		{name: "missing text", raw: `{"seconds":5}`, wantErr: true},
		{name: "blank text", raw: `{"text":"   ","seconds":5}`, wantErr: true},
		{name: "missing seconds", raw: `{"text":"hola"}`, wantErr: true},
		{name: "zero seconds", raw: `{"text":"hola","seconds":0}`, wantErr: true},
		{name: "negative seconds", raw: `{"text":"hola","seconds":-1}`, wantErr: true},
		{name: "seconds too high", raw: `{"text":"hola","seconds":121}`, wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			payload, err := ParseWarning(json.RawMessage(tc.raw))
			if tc.wantErr {
				if err == nil {
					t.Fatalf("ParseWarning() = %+v, want error", payload)
				}
				if !errors.Is(err, ErrInvalidWarning) {
					t.Fatalf("error = %v, want ErrInvalidWarning", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseWarning: %v", err)
			}
			var want WarningPayload
			if err := json.Unmarshal([]byte(tc.raw), &want); err != nil {
				t.Fatalf("test payload: %v", err)
			}
			if payload.Text != want.Text || payload.Seconds != want.Seconds {
				t.Errorf("payload = %+v, want %+v", payload, want)
			}
		})
	}
}

func TestNormalizeState(t *testing.T) {
	tests := map[string]string{
		StateIdle:      StateIdle,
		StateLocked:    StateLocked,
		StateWarning:   StateWarning,
		StateRebooting: StateRebooting,
		"":             StateIdle,
		"unknown":      StateIdle,
		"LOCKED":       StateIdle,
	}
	for in, want := range tests {
		if got := NormalizeState(in); got != want {
			t.Errorf("NormalizeState(%q) = %q, want %q", in, got, want)
		}
	}
}
