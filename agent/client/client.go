// Package client implements the outbound HTTP client used against the admin
// control service.
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

const (
	requestTimeout = 10 * time.Second
	maxBodyBytes   = 1 << 20
)

// ErrUnauthorized means the admin rejected the agent token (401/403).
var ErrUnauthorized = errors.New("unauthorized")

// StatusError reports a non-2xx response that is not an auth failure.
type StatusError struct {
	StatusCode int
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("admin responded with HTTP %d", e.StatusCode)
}

// Client is a thin JSON client for the frozen pilot protocol.
type Client struct {
	baseURL string
	token   string
	agentID string
	http    *http.Client
}

// New builds a client. baseURL must already be normalized by config.
func New(baseURL, token, agentID string) *Client {
	transport := &http.Transport{
		Proxy:                 nil, // never use environment proxies on the isolated LAN
		MaxIdleConns:          1,
		MaxIdleConnsPerHost:   1,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   requestTimeout,
		ExpectContinueTimeout: time.Second,
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		agentID: agentID,
		http: &http.Client{
			Timeout:   requestTimeout,
			Transport: transport,
		},
	}
}

// AgentID returns the configured agent identity.
func (c *Client) AgentID() string {
	return c.agentID
}

// Heartbeat sends one heartbeat and returns the server response.
func (c *Client) Heartbeat(ctx context.Context, req protocol.HeartbeatRequest) (protocol.HeartbeatResponse, error) {
	var resp protocol.HeartbeatResponse
	if err := c.doJSON(ctx, http.MethodPost, "/agent/heartbeat", true, req, &resp); err != nil {
		return protocol.HeartbeatResponse{}, err
	}
	if !resp.OK {
		return protocol.HeartbeatResponse{}, fmt.Errorf("heartbeat rejected: ok=false")
	}
	return resp, nil
}

// Ack acknowledges a command.
func (c *Client) Ack(ctx context.Context, commandID string, ack protocol.AckRequest) error {
	if commandID == "" {
		return fmt.Errorf("ack: empty command id")
	}
	if ack.AgentID == "" {
		ack.AgentID = c.agentID
	}
	path := "/agent/commands/" + url.PathEscape(commandID) + "/ack"
	var resp protocol.AckResponse
	if err := c.doJSON(ctx, http.MethodPost, path, true, ack, &resp); err != nil {
		return err
	}
	if !resp.OK {
		return fmt.Errorf("ack rejected: ok=false")
	}
	return nil
}

// Health checks the unauthenticated health endpoint.
func (c *Client) Health(ctx context.Context) error {
	var resp struct {
		OK bool `json:"ok"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/agent/health", false, nil, &resp); err != nil {
		return err
	}
	if !resp.OK {
		return fmt.Errorf("health rejected: ok=false")
	}
	return nil
}

func (c *Client) doJSON(ctx context.Context, method, path string, auth bool, in, out any) error {
	var body io.Reader
	if in != nil {
		data, err := json.Marshal(in)
		if err != nil {
			return fmt.Errorf("marshal request: %w", err)
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "nac-agent")
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if auth {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("http request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		io.Copy(io.Discard, io.LimitReader(resp.Body, maxBodyBytes))
		return fmt.Errorf("%w: HTTP %d", ErrUnauthorized, resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		io.Copy(io.Discard, io.LimitReader(resp.Body, maxBodyBytes))
		return &StatusError{StatusCode: resp.StatusCode}
	}
	if out == nil {
		io.Copy(io.Discard, io.LimitReader(resp.Body, maxBodyBytes))
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	if err != nil {
		return fmt.Errorf("read response: %w", err)
	}
	if len(data) == 0 {
		return fmt.Errorf("empty response")
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("decode response: %w", err)
	}
	return nil
}
