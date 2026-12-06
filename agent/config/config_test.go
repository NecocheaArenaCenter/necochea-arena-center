package config

import (
	"path/filepath"
	"strings"
	"testing"
)

func validConfig() Config {
	return Config{
		AgentID:          "DarioPC",
		DisplayName:      "DarioPC",
		AdminURL:         "http://192.168.1.6:3100",
		Token:            strings.Repeat("0", 64),
		HeartbeatSeconds: 5,
		LogFile:          "C:\\NAC\\agent\\agent.log",
	}
}

func TestLoadSample(t *testing.T) {
	cfg, err := Load("config.sample.json")
	if err != nil {
		t.Fatalf("Load(config.sample.json): %v", err)
	}
	if cfg.AgentID != "DarioPC" {
		t.Errorf("AgentID = %q, want DarioPC", cfg.AgentID)
	}
	if cfg.DisplayName != "DarioPC" {
		t.Errorf("DisplayName = %q, want DarioPC", cfg.DisplayName)
	}
	if cfg.AdminURL != "http://192.168.1.6:3100" {
		t.Errorf("AdminURL = %q", cfg.AdminURL)
	}
	if len(cfg.Token) != 64 {
		t.Errorf("token length = %d, want 64", len(cfg.Token))
	}
	if cfg.HeartbeatSeconds != 5 {
		t.Errorf("HeartbeatSeconds = %d, want 5", cfg.HeartbeatSeconds)
	}
	if cfg.LogFile != "C:\\NAC\\agent\\agent.log" {
		t.Errorf("LogFile = %q", cfg.LogFile)
	}
}

func TestNormalize(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")

	cfg := Config{
		AgentID:     "  DarioPC  ",
		DisplayName: " ",
		AdminURL:    "  http://192.168.1.6:3100/// ",
		Token:       "  " + strings.Repeat("0", 64) + "  ",
		LogFile:     "logs/agent.log",
	}
	cfg.Normalize(path)

	if cfg.AgentID != "DarioPC" {
		t.Errorf("AgentID = %q", cfg.AgentID)
	}
	if cfg.DisplayName != "DarioPC" {
		t.Errorf("DisplayName = %q, want fallback to AgentID", cfg.DisplayName)
	}
	if cfg.AdminURL != "http://192.168.1.6:3100" {
		t.Errorf("AdminURL = %q", cfg.AdminURL)
	}
	if cfg.Token != strings.Repeat("0", 64) {
		t.Errorf("Token was not trimmed")
	}
	if cfg.HeartbeatSeconds != DefaultHeartbeatSeconds {
		t.Errorf("HeartbeatSeconds = %d, want %d", cfg.HeartbeatSeconds, DefaultHeartbeatSeconds)
	}
	wantLog := filepath.Join(dir, "logs", "agent.log")
	if cfg.LogFile != wantLog {
		t.Errorf("LogFile = %q, want %q", cfg.LogFile, wantLog)
	}
	if err := cfg.Validate(); err != nil {
		t.Errorf("Validate: %v", err)
	}
}

func TestNormalizeDefaultLogFile(t *testing.T) {
	dir := t.TempDir()
	cfg := validConfig()
	cfg.LogFile = ""
	cfg.Normalize(filepath.Join(dir, "config.json"))
	want := filepath.Join(dir, "agent.log")
	if cfg.LogFile != want {
		t.Errorf("LogFile = %q, want %q", cfg.LogFile, want)
	}
}

func TestValidate(t *testing.T) {
	tests := []struct {
		name    string
		mutate  func(*Config)
		wantErr bool
	}{
		{name: "valid", mutate: func(*Config) {}},
		{name: "short agent id", mutate: func(c *Config) { c.AgentID = "ab" }, wantErr: true},
		{name: "agent id starts with dash", mutate: func(c *Config) { c.AgentID = "-Dario" }, wantErr: true},
		{name: "agent id has space", mutate: func(c *Config) { c.AgentID = "Dario PC" }, wantErr: true},
		{name: "agent id too long", mutate: func(c *Config) {
			c.AgentID = "A" + strings.Repeat("b", 32)
		}, wantErr: true},
		{name: "agent id max length", mutate: func(c *Config) {
			c.AgentID = "A" + strings.Repeat("b", 31)
		}},
		{name: "token short", mutate: func(c *Config) { c.Token = strings.Repeat("0", 63) }, wantErr: true},
		{name: "token uppercase", mutate: func(c *Config) { c.Token = strings.Repeat("A", 64) }, wantErr: true},
		{name: "token non hex", mutate: func(c *Config) { c.Token = strings.Repeat("g", 64) }, wantErr: true},
		{name: "url ftp", mutate: func(c *Config) { c.AdminURL = "ftp://192.168.1.6:3100" }, wantErr: true},
		{name: "url no scheme", mutate: func(c *Config) { c.AdminURL = "192.168.1.6:3100" }, wantErr: true},
		{name: "url no host", mutate: func(c *Config) { c.AdminURL = "http:///agent" }, wantErr: true},
		{name: "url query", mutate: func(c *Config) { c.AdminURL = "http://192.168.1.6:3100?x=1" }, wantErr: true},
		{name: "url fragment", mutate: func(c *Config) { c.AdminURL = "http://192.168.1.6:3100#x" }, wantErr: true},
		{name: "url credentials", mutate: func(c *Config) { c.AdminURL = "http://user:pass@192.168.1.6:3100" }, wantErr: true},
		{name: "url https", mutate: func(c *Config) { c.AdminURL = "https://192.168.1.6:3100" }},
		{name: "heartbeat too low", mutate: func(c *Config) { c.HeartbeatSeconds = MinHeartbeatSeconds - 1 }, wantErr: true},
		{name: "heartbeat min", mutate: func(c *Config) { c.HeartbeatSeconds = MinHeartbeatSeconds }},
		{name: "heartbeat max", mutate: func(c *Config) { c.HeartbeatSeconds = MaxHeartbeatSeconds }},
		{name: "heartbeat too high", mutate: func(c *Config) { c.HeartbeatSeconds = MaxHeartbeatSeconds + 1 }, wantErr: true},
		{name: "missing log file", mutate: func(c *Config) { c.LogFile = "" }, wantErr: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validConfig()
			tc.mutate(&cfg)
			err := cfg.Validate()
			if tc.wantErr && err == nil {
				t.Fatalf("Validate() = nil, want error")
			}
			if !tc.wantErr && err != nil {
				t.Fatalf("Validate() = %v, want nil", err)
			}
			if err != nil && strings.Contains(err.Error(), cfg.Token) {
				t.Fatalf("Validate() error leaks the token: %v", err)
			}
		})
	}
}

func TestLoadMissingFile(t *testing.T) {
	if _, err := Load(filepath.Join(t.TempDir(), "nope.json")); err == nil {
		t.Fatal("Load() = nil, want error")
	}
}
