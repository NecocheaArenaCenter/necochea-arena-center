// Package protocol defines the frozen HTTP wire types shared with the admin
// service for the F19 pilot.
package protocol

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
)

// Agent modes reported in the heartbeat.
const AgentModeTray = "tray"

// Overlay states reported in the heartbeat.
const (
	StateIdle      = "idle"
	StateLocked    = "locked"
	StateWarning   = "warning"
	StateRebooting = "rebooting"
)

// Command types accepted by the pilot agent.
const (
	CommandStatus  = "status"
	CommandLock    = "lock"
	CommandUnlock  = "unlock"
	CommandWarning = "warning"
	CommandReboot  = "reboot"
	CommandPing    = "ping"
)

// Ack statuses.
const (
	AckAcked  = "acked"
	AckFailed = "failed"
)

// Error codes used in the ack error field.
const (
	ErrCodeInvalidPayload     = "invalid_payload"
	ErrCodeUnsupportedCommand = "unsupported_command"
	ErrCodeOverlayError       = "overlay_error"
	ErrCodeRebootFailed       = "reboot_failed"
)

// HeartbeatRequest is the exact body sent to POST /agent/heartbeat.
type HeartbeatRequest struct {
	AgentID       string `json:"agent_id"`
	Hostname      string `json:"hostname"`
	IP            string `json:"ip"`
	State         string `json:"state"`
	AgentMode     string `json:"agent_mode"`
	Version       string `json:"version"`
	UptimeSeconds int64  `json:"uptime_seconds"`
	Locked        bool   `json:"locked"`
}

// Command is a server-issued command returned in the heartbeat response.
type Command struct {
	CommandID      string          `json:"command_id"`
	Type           string          `json:"type"`
	Payload        json.RawMessage `json:"payload"`
	IssuedAt       string          `json:"issued_at"`
	IdempotencyKey string          `json:"idempotency_key"`
	Attempts       int             `json:"attempts"`
}

// HeartbeatResponse is the response of POST /agent/heartbeat.
type HeartbeatResponse struct {
	OK                   bool      `json:"ok"`
	ServerTime           string    `json:"server_time"`
	OnlineTimeoutSeconds int       `json:"online_timeout_seconds"`
	Commands             []Command `json:"commands"`
}

// AckRequest is the body sent to POST /agent/commands/<id>/ack.
type AckRequest struct {
	AgentID string `json:"agent_id"`
	Status  string `json:"status"`
	Detail  string `json:"detail,omitempty"`
	Error   string `json:"error,omitempty"`
}

// AckResponse is the response of the ack endpoint.
type AckResponse struct {
	OK      bool            `json:"ok"`
	Command json.RawMessage `json:"command,omitempty"`
}

// WarningPayload is the payload of the warning command.
type WarningPayload struct {
	Text    string `json:"text"`
	Seconds int    `json:"seconds"`
}

const (
	MinWarningSeconds = 1
	MaxWarningSeconds = 120
)

// ErrInvalidWarning marks a warning payload that the agent refuses to display.
var ErrInvalidWarning = errors.New("invalid warning payload")

// ParseWarning decodes and validates a warning command payload.
func ParseWarning(raw json.RawMessage) (WarningPayload, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return WarningPayload{}, fmt.Errorf("%w: empty payload", ErrInvalidWarning)
	}
	var payload WarningPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return WarningPayload{}, fmt.Errorf("%w: %v", ErrInvalidWarning, err)
	}
	if len(bytes.TrimSpace([]byte(payload.Text))) == 0 {
		return WarningPayload{}, fmt.Errorf("%w: text is empty", ErrInvalidWarning)
	}
	if payload.Seconds < MinWarningSeconds || payload.Seconds > MaxWarningSeconds {
		return WarningPayload{}, fmt.Errorf("%w: seconds must be between %d and %d", ErrInvalidWarning, MinWarningSeconds, MaxWarningSeconds)
	}
	return payload, nil
}

// OverlaySnapshot is the state the overlay reports to the heartbeat builder.
type OverlaySnapshot struct {
	State  string
	Locked bool
}

// NormalizeState maps an unknown state to idle.
func NormalizeState(state string) string {
	switch state {
	case StateLocked, StateWarning, StateRebooting:
		return state
	default:
		return StateIdle
	}
}
