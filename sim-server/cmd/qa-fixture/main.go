// Command qa-fixture builds the QA fixture site: one site where every state a pair of cable ends
// can be in shows at once, run by eight people. Running it again deletes that site (its domain on
// mapper-server too) and builds it the same way.
//
//	go run ./cmd/qa-fixture            # rebuild QA-FIXTURE
//	go run ./cmd/qa-fixture -dry-run   # only count what a rebuild would delete (rolled back)
//
// It drives the simulator's API and, through it, the app API, like a person in the app would.
// The portal's Clear and device approval use the dev admin key. mapper-server has no API to
// delete a domain, so the reset is one SQL transaction (reset.sql) on the local dev database.
package main

import (
	_ "embed"
	"flag"
	"fmt"
	"os"
	"strings"
	"time"
)

//go:embed reset.sql
var resetSQL string

type config struct {
	site, sim, mapper, mappingKey, adminKey, pg string
	dryRun, resetOnly                           bool
}

func main() {
	var c config
	flag.StringVar(&c.site, "site", "QA-FIXTURE", "site external id (must start with QA-FIXTURE)")
	flag.StringVar(&c.sim, "sim", env("SIM_URL", "http://localhost:8090"), "sim-server")
	flag.StringVar(&c.mapper, "mapper", env("SIM_TARGET", "http://localhost:8081"), "mapper-server")
	flag.StringVar(&c.mappingKey, "mapping-key", env("SIM_API_KEY", "dev-mapping-key-0001"), "mapper-server mapping key (reads assignments)")
	flag.StringVar(&c.adminKey, "admin-key", env("MAPPER_ADMIN_KEY", "dev-admin-key-00001"), "mapper-server admin key (device approval, Clear)")
	flag.StringVar(&c.pg, "pg", env("MAPPER_PG_CONTAINER", "mapper-pg"), "mapper-server's Postgres container")
	flag.BoolVar(&c.dryRun, "dry-run", false, "count what the reset would delete, roll back, stop")
	flag.BoolVar(&c.resetOnly, "reset-only", false, "delete the fixture and stop")
	flag.Parse()
	if !strings.HasPrefix(c.site, "QA-FIXTURE") {
		fatal("refusing %q: the fixture only ever touches sites whose id starts with QA-FIXTURE", c.site)
	}
	f := &fixture{config: c, start: time.Now()}
	if err := f.run(); err != nil {
		fatal("%v", err)
	}
}

func env(name, def string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return def
}

func fatal(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "qa-fixture: "+format+"\n", a...)
	os.Exit(1)
}
