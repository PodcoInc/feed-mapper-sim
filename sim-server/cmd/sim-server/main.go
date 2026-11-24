// sim-server: the Feed Mapper simulator's backend. It runs simulated devices
// against a mapper-server over the real device protocol and, later, plays the
// app's backend. See docs/design/design.html.
package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/api"
	"feed-mapper-sim/internal/config"
	"feed-mapper-sim/internal/devices"
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
)

func main() {
	log := zerolog.New(zerolog.ConsoleWriter{Out: os.Stderr, TimeFormat: time.TimeOnly}).With().Timestamp().Logger()
	if os.Getenv("SIM_LOG_LEVEL") == "debug" {
		zerolog.SetGlobalLevel(zerolog.DebugLevel)
	} else {
		zerolog.SetGlobalLevel(zerolog.InfoLevel)
	}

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
	mgr := devices.New(simdevice.Env{
		WSURL:          client.DeviceWSURL(),
		CTMaxCurrent:   client.MaxCurrent,
		StatusOnChange: true,
	}, st, srcs, hub, log)
	if err := mgr.Load(); err != nil {
		log.Fatal().Err(err).Msg("devices")
	}

	srv := &http.Server{
		Addr: cfg.Listen,
		Handler: (&api.Server{
			Devices: mgr, Sources: srcs, Hub: hub, Target: cfg.Target, PortalURL: cfg.PortalURL, Log: log,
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
