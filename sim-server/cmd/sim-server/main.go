// sim-server: the Feed Mapper simulator's backend. It runs simulated devices
// against a mapper-server over the real device protocol and, later, plays the
// app's backend. See docs/design/design.html.
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/api"
	"feed-mapper-sim/internal/appusers"
	"feed-mapper-sim/internal/auth"
	"feed-mapper-sim/internal/config"
	"feed-mapper-sim/internal/devices"
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/names"
	"feed-mapper-sim/internal/proxy"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
	"feed-mapper-sim/internal/verdict"
	"feed-mapper-sim/internal/version"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "hash-password" {
		h, err := auth.Hash(os.Args[2])
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(h)
		return
	}
	log := zerolog.New(zerolog.ConsoleWriter{Out: os.Stderr, TimeFormat: time.TimeOnly}).With().Timestamp().Logger()
	if os.Getenv("SIM_LOG_LEVEL") == "debug" {
		zerolog.SetGlobalLevel(zerolog.DebugLevel)
	} else {
		zerolog.SetGlobalLevel(zerolog.InfoLevel)
	}
	log.Info().Str("version", version.Version).Str("commit", version.Commit).Msg("sim-server")

	cfg, err := config.Load()
	if err != nil {
		log.Fatal().Err(err).Msg("settings")
	}
	client := mapper.New(cfg.Target, cfg.APIKey)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	err = client.CheckMappingKey(ctx)
	cancel()
	if err != nil {
		log.Fatal().Err(err).Msg("mapper-server")
	}
	st, err := state.Open(cfg.StateDir)
	if err != nil {
		log.Fatal().Err(err).Msg("state directory")
	}

	srcs, err := sources.Open(st)
	if err != nil {
		log.Fatal().Err(err).Msg("sources")
	}
	hub := trace.New(5000)
	siteStore, err := sites.Open(st)
	if err != nil {
		log.Fatal().Err(err).Msg("sites")
	}
	siteStore.Source = srcs.Get
	srcs.UsedBy = siteStore.UsedBy
	mgr := devices.New(simdevice.Env{
		WSURL:          client.DeviceWSURL(),
		CTMaxCurrent:   client.MaxCurrent,
		StatusOnChange: true,
	}, st, srcs, siteStore, hub, log)
	// The devices' names are the portal's (given when approved): read from mapper-server.
	deviceNames := names.New()
	deviceNames.OnChange = mgr.NamesChanged
	mgr.Names = deviceNames
	go deviceNames.Run(context.Background(), 5*time.Second, func(ctx context.Context) ([]names.Device, error) {
		list, err := client.Devices(ctx)
		out := make([]names.Device, len(list))
		for i, d := range list {
			out[i] = names.Device{DeviceID: d.DeviceID, Name: d.Name}
		}
		return out, err
	})
	answers, err := verdict.OpenLog(st)
	if err != nil {
		log.Fatal().Err(err).Msg("runs.jsonl")
	}
	resolver := verdict.Resolver{At: siteStore.At, Twins: siteStore.Twins, Name: deviceNames.Name}
	// Whether mapper-server answers, for the pages to say so when it does not.
	probe := api.NewProbe(cfg.Target)
	go probe.Run(context.Background())
	mgr.OnCapture = func(runID string, cfg simdevice.Config, durationMs uint32) {
		if err := answers.Capture(runID, cfg, durationMs, resolver); err != nil {
			log.Error().Err(err).Str("run", runID).Msg("recording the answer key")
		}
		// As it ends: what changed meanwhile (a clamp moved, a line switched) makes it unjudgeable.
		mac := cfg.MAC
		time.AfterFunc(time.Duration(durationMs)*time.Millisecond, func() {
			if now, ok := mgr.Config(mac); ok {
				if err := answers.CaptureEnd(runID, now, resolver); err != nil {
					log.Error().Err(err).Str("run", runID).Msg("recording the capture's end")
				}
			}
		})
	}
	if err := mgr.Load(); err != nil {
		log.Fatal().Err(err).Msg("devices")
	}

	users, err := appusers.Open(st, client, hub, log)
	if err != nil {
		log.Fatal().Err(err).Msg("app users")
	}
	renewCtx, stopRenew := context.WithCancel(context.Background())
	defer stopRenew()
	go users.RenewLoop(renewCtx)
	var signIn *auth.Auth
	if cfg.Auth {
		list, err := auth.ParseUsers(cfg.Users)
		if err != nil {
			log.Fatal().Err(err).Msg("settings")
		}
		signIn = auth.New(true, list)
	} else {
		signIn = auth.New(false, nil)
	}

	srv := &http.Server{
		Addr: cfg.Listen,
		Handler: (&api.Server{
			Devices: mgr, Sources: srcs, Hub: hub, Auth: signIn, Users: users, Sites: siteStore, Mapper: client,
			Verdicts: &verdict.Service{Log: answers, Mapper: client}, Resolver: resolver,
			Proxy:  &proxy.Proxy{Target: cfg.Target, Users: users, Hub: hub, Log: log, Client: &http.Client{Timeout: 30 * time.Second}, OnSuccess: mgr.AppCall},
			Target: cfg.Target, PortalURL: cfg.PortalURL, Log: log, Probe: probe,
		}).Router(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		log.Info().Str("listen", cfg.Listen).Str("target", cfg.Target).Str("state", st.Path()).Msg("sim-server up")
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal().Err(err).Msg("listen")
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	log.Info().Msg("shutting down")
	sctx, scancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer scancel()
	_ = srv.Shutdown(sctx)
	mgr.StopAll()
}
