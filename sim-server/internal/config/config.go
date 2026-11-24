// Package config reads the sim-server's settings from the environment and
// refuses unsafe ones.
package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
)

// Config is the sim-server's settings.
type Config struct {
	Listen         string // SIM_LISTEN
	Target         string // SIM_TARGET: mapper-server's address
	AllowedTargets []string
	APIKey         string // SIM_API_KEY: a mapping key
	Auth           bool   // SIM_AUTH
	StateDir       string // SIM_STATE_DIR
	PortalURL      string // SIM_PORTAL_URL
	Users          string // SIM_USERS: name:bcrypt,… (SIM_AUTH=on)
}

func env(name, def string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return def
}

// Load reads and checks the settings.
func Load() (*Config, error) {
	c := &Config{
		Listen:    env("SIM_LISTEN", "127.0.0.1:8090"),
		Target:    strings.TrimRight(env("SIM_TARGET", "http://localhost:8081"), "/"),
		APIKey:    os.Getenv("SIM_API_KEY"),
		StateDir:  env("SIM_STATE_DIR", "./state"),
		PortalURL: env("SIM_PORTAL_URL", "http://localhost:5180/feed-mapper"),
		Users:     os.Getenv("SIM_USERS"),
	}
	for _, h := range strings.Split(env("SIM_ALLOWED_TARGETS", "localhost,127.0.0.1"), ",") {
		if h = strings.TrimSpace(h); h != "" {
			c.AllowedTargets = append(c.AllowedTargets, strings.ToLower(h))
		}
	}
	switch env("SIM_AUTH", "off") {
	case "off":
	case "on":
		c.Auth = true
	default:
		return nil, fmt.Errorf("SIM_AUTH is on or off")
	}
	return c, c.check()
}

func (c *Config) check() error {
	u, err := url.Parse(c.Target)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return fmt.Errorf("SIM_TARGET must be http(s)://host[:port], not %q", c.Target)
	}
	host := strings.ToLower(u.Hostname())
	allowed := false
	for _, a := range c.AllowedTargets {
		if host == a {
			allowed = true
		}
	}
	if !allowed {
		return fmt.Errorf("SIM_TARGET host %q is not in SIM_ALLOWED_TARGETS (%s): the simulator never connects to production",
			host, strings.Join(c.AllowedTargets, ","))
	}
	if c.APIKey == "" {
		return fmt.Errorf("SIM_API_KEY is required (a mapping key)")
	}
	if c.Auth {
		if strings.TrimSpace(c.Users) == "" {
			return fmt.Errorf("SIM_AUTH=on needs SIM_USERS (name:bcrypt-hash,…; sim-server hash-password makes a hash)")
		}
		return nil
	}
	if !isLoopback(c.Listen) {
		return fmt.Errorf("SIM_AUTH=off only listens on a loopback address, not %q", c.Listen)
	}
	return nil
}

func isLoopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
