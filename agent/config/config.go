// Package config loads and validates the NAC pilot agent configuration.
package config

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const (
	// DefaultHeartbeatSeconds is used when heartbeat_seconds is omitted or zero.
	DefaultHeartbeatSeconds = 5
	// MinHeartbeatSeconds is the lowest accepted heartbeat interval.
	MinHeartbeatSeconds = 2
	// MaxHeartbeatSeconds is the highest accepted heartbeat interval.
	MaxHeartbeatSeconds = 60
)

var (
	agentIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$`)
	tokenPattern   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Config is the on-disk configuration of the agent.
type Config struct {
	AgentID          string `json:"agent_id"`
	DisplayName      string `json:"display_name"`
	AdminURL         string `json:"admin_url"`
	Token            string `json:"token"`
	HeartbeatSeconds int    `json:"heartbeat_seconds"`
	LogFile          string `json:"log_file"`
}

// Load reads, normalizes and validates a configuration file.
func Load(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read config %s: %w", path, err)
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		return nil, fmt.Errorf("parse config %s: %w", path, err)
	}
	cfg.Normalize(path)
	if err := cfg.Validate(); err != nil {
		return nil, fmt.Errorf("invalid config %s: %w", path, err)
	}
	return &cfg, nil
}

// Normalize trims user input, applies defaults and resolves relative paths
// against the directory that holds the configuration file.
func (c *Config) Normalize(configPath string) {
	c.AgentID = strings.TrimSpace(c.AgentID)
	c.DisplayName = strings.TrimSpace(c.DisplayName)
	c.AdminURL = strings.TrimRight(strings.TrimSpace(c.AdminURL), "/")
	c.Token = strings.TrimSpace(c.Token)
	c.LogFile = strings.TrimSpace(c.LogFile)

	if c.DisplayName == "" {
		c.DisplayName = c.AgentID
	}
	if c.HeartbeatSeconds == 0 {
		c.HeartbeatSeconds = DefaultHeartbeatSeconds
	}
	if c.LogFile == "" {
		c.LogFile = "agent.log"
	}
	if !filepath.IsAbs(c.LogFile) {
		dir := filepath.Dir(configPath)
		c.LogFile = filepath.Join(dir, c.LogFile)
	}
}

// Validate reports the first invalid field without echoing secrets.
func (c *Config) Validate() error {
	if !agentIDPattern.MatchString(c.AgentID) {
		return fmt.Errorf("agent_id must match %s", agentIDPattern.String())
	}
	if !tokenPattern.MatchString(c.Token) {
		return fmt.Errorf("token must be 64 lowercase hexadecimal characters")
	}
	if err := validateAdminURL(c.AdminURL); err != nil {
		return err
	}
	if c.HeartbeatSeconds < MinHeartbeatSeconds || c.HeartbeatSeconds > MaxHeartbeatSeconds {
		return fmt.Errorf("heartbeat_seconds must be between %d and %d", MinHeartbeatSeconds, MaxHeartbeatSeconds)
	}
	if c.LogFile == "" {
		return fmt.Errorf("log_file must not be empty")
	}
	return nil
}

func validateAdminURL(raw string) error {
	if raw == "" {
		return fmt.Errorf("admin_url must not be empty")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("admin_url is not a valid URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("admin_url must use http or https")
	}
	if u.Host == "" || u.Hostname() == "" {
		return fmt.Errorf("admin_url must include a host")
	}
	if u.User != nil {
		return fmt.Errorf("admin_url must not include credentials")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return fmt.Errorf("admin_url must not include a query or fragment")
	}
	return nil
}
