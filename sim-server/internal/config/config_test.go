package config

import (
	"strings"
	"testing"
)

func TestTargetMustBeAllowed(t *testing.T) {
	t.Setenv("SIM_API_KEY", "dev-mapping-key-0001")
	t.Setenv("SIM_TARGET", "https://mapper.example.com")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "SIM_ALLOWED_TARGETS") {
		t.Fatalf("production target accepted: %v", err)
	}
	t.Setenv("SIM_TARGET", "http://localhost:8081")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
}

func TestNoAuthOnlyOnLoopback(t *testing.T) {
	t.Setenv("SIM_API_KEY", "dev-mapping-key-0001")
	t.Setenv("SIM_LISTEN", "0.0.0.0:8090")
	if _, err := Load(); err == nil {
		t.Fatal("SIM_AUTH=off accepted on all interfaces")
	}
	t.Setenv("SIM_LISTEN", "127.0.0.1:8090")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
}

func TestKeyRequired(t *testing.T) {
	t.Setenv("SIM_API_KEY", "")
	if _, err := Load(); err == nil {
		t.Fatal("no key accepted")
	}
}
