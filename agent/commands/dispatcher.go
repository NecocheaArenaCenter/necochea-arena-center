// Package commands implements the idempotent command dispatcher executed by
// the agent heartbeat loop.
package commands

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

const dedupeLimit = 100

// Overlay is the local UI surface controlled by commands.
type Overlay interface {
	ShowLock() error
	ShowWarning(text string, seconds int) error
	Hide() error
	Snapshot() protocol.OverlaySnapshot
}

// RebootingOverlay is optionally implemented by overlays that can expose the
// rebooting state in the heartbeat.
type RebootingOverlay interface {
	MarkRebooting()
}

// System performs privileged machine actions.
type System interface {
	Reboot() error
}

// Clock allows deterministic logging and future time-based behavior.
type Clock interface {
	Now() time.Time
}

// Logger is the subset of log/slog.Logger used by the dispatcher.
type Logger interface {
	Info(msg string, args ...any)
	Error(msg string, args ...any)
}

// AckFunc delivers one ack to the admin service.
type AckFunc func(ctx context.Context, ack protocol.AckRequest) error

// Dispatcher executes commands exactly once per command_id and acknowledges
// them immediately.
type Dispatcher struct {
	agentID string
	overlay Overlay
	system  System
	clock   Clock
	logger  Logger

	handleMu sync.Mutex // serializes command handling so dedupe is atomic
	mu       sync.Mutex
	done     map[string]protocol.AckRequest
	order    []string
}

// New builds a dispatcher.
func New(agentID string, overlay Overlay, system System, clock Clock, logger Logger) *Dispatcher {
	return &Dispatcher{
		agentID: agentID,
		overlay: overlay,
		system:  system,
		clock:   clock,
		logger:  logger,
		done:    make(map[string]protocol.AckRequest),
	}
}

// Handle executes cmd and acknowledges it. Replays of an already acknowledged
// command_id re-send the stored ack without repeating the effect.
func (d *Dispatcher) Handle(ctx context.Context, cmd protocol.Command, ack AckFunc) error {
	if ack == nil {
		return fmt.Errorf("dispatch %q: nil ack function", cmd.CommandID)
	}
	if cmd.CommandID == "" {
		return fmt.Errorf("dispatch: command without command_id")
	}

	d.handleMu.Lock()
	defer d.handleMu.Unlock()

	if stored, ok := d.lookup(cmd.CommandID); ok {
		d.logInfo("command replay", "command_id", cmd.CommandID, "type", cmd.Type)
		return ack(ctx, stored)
	}

	start := time.Now()
	if d.clock != nil {
		start = d.clock.Now()
	}

	if cmd.Type == protocol.CommandReboot {
		return d.handleReboot(ctx, cmd, ack, start)
	}

	result := d.execute(cmd)
	d.remember(cmd.CommandID, result)
	if err := ack(ctx, result); err != nil {
		return fmt.Errorf("ack command %s: %w", cmd.CommandID, err)
	}
	d.logHandled(cmd, result, start)
	return nil
}

func (d *Dispatcher) handleReboot(ctx context.Context, cmd protocol.Command, ack AckFunc, start time.Time) error {
	// Schedule the delayed reboot first; only a successfully scheduled reboot
	// may be reported as acked/rebooting.
	if err := d.system.Reboot(); err != nil {
		d.logError("reboot scheduling failed", "command_id", cmd.CommandID, "error", err)
		result := d.failed("no se pudo programar el reinicio", protocol.ErrCodeRebootFailed)
		d.remember(cmd.CommandID, result)
		if ackErr := ack(ctx, result); ackErr != nil {
			return fmt.Errorf("ack reboot failure %s: %w", cmd.CommandID, ackErr)
		}
		d.logHandled(cmd, result, start)
		return nil
	}

	if marker, ok := d.overlay.(RebootingOverlay); ok {
		marker.MarkRebooting()
	}
	result := d.acked("reinicio programado")
	d.remember(cmd.CommandID, result)
	if err := ack(ctx, result); err != nil {
		// The machine will still reboot; never retry the reboot itself.
		return fmt.Errorf("ack reboot %s: %w", cmd.CommandID, err)
	}
	d.logHandled(cmd, result, start)
	return nil
}

func (d *Dispatcher) execute(cmd protocol.Command) protocol.AckRequest {
	switch cmd.Type {
	case protocol.CommandStatus:
		snap := d.overlay.Snapshot()
		return d.acked(fmt.Sprintf("estado=%s bloqueado=%t", protocol.NormalizeState(snap.State), snap.Locked))
	case protocol.CommandLock:
		if err := d.overlay.ShowLock(); err != nil {
			return d.failed(err.Error(), protocol.ErrCodeOverlayError)
		}
		return d.acked("estación bloqueada")
	case protocol.CommandUnlock:
		if err := d.overlay.Hide(); err != nil {
			return d.failed(err.Error(), protocol.ErrCodeOverlayError)
		}
		return d.acked("estación desbloqueada")
	case protocol.CommandWarning:
		payload, err := protocol.ParseWarning(cmd.Payload)
		if err != nil {
			return d.failed(err.Error(), protocol.ErrCodeInvalidPayload)
		}
		if err := d.overlay.ShowWarning(payload.Text, payload.Seconds); err != nil {
			return d.failed(err.Error(), protocol.ErrCodeOverlayError)
		}
		return d.acked("aviso mostrado")
	case protocol.CommandPing:
		return d.acked("pong")
	default:
		return d.failed("tipo de comando no soportado: "+cmd.Type, protocol.ErrCodeUnsupportedCommand)
	}
}

func (d *Dispatcher) acked(detail string) protocol.AckRequest {
	return protocol.AckRequest{AgentID: d.agentID, Status: protocol.AckAcked, Detail: detail}
}

func (d *Dispatcher) failed(detail, code string) protocol.AckRequest {
	return protocol.AckRequest{AgentID: d.agentID, Status: protocol.AckFailed, Detail: detail, Error: code}
}

func (d *Dispatcher) lookup(commandID string) (protocol.AckRequest, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	ack, ok := d.done[commandID]
	return ack, ok
}

func (d *Dispatcher) remember(commandID string, ack protocol.AckRequest) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if _, exists := d.done[commandID]; exists {
		return
	}
	d.done[commandID] = ack
	d.order = append(d.order, commandID)
	for len(d.order) > dedupeLimit {
		oldest := d.order[0]
		d.order = d.order[1:]
		delete(d.done, oldest)
	}
}

func (d *Dispatcher) logHandled(cmd protocol.Command, result protocol.AckRequest, start time.Time) {
	elapsed := time.Since(start)
	if d.clock != nil {
		elapsed = d.clock.Now().Sub(start)
	}
	d.logInfo("command handled",
		"command_id", cmd.CommandID,
		"type", cmd.Type,
		"status", result.Status,
		"elapsed", elapsed.String(),
	)
}

func (d *Dispatcher) logInfo(msg string, args ...any) {
	if d.logger != nil {
		d.logger.Info(msg, args...)
	}
}

func (d *Dispatcher) logError(msg string, args ...any) {
	if d.logger != nil {
		d.logger.Error(msg, args...)
	}
}
