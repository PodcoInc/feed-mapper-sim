package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"feed-mapper-sim/internal/appusers"
	"feed-mapper-sim/internal/auth"
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/verdict"
	"feed-mapper-sim/internal/version"
)

// The tester's sign-in, the app users and their tokens, and the sites
// (design §5, §6).

func (s *Server) login(c *gin.Context) {
	var body struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if !bind(c, &body) {
		return
	}
	if !s.Auth.On {
		c.JSON(http.StatusOK, s.meBody("local"))
		return
	}
	id, err := s.Auth.Login(body.Name, body.Password)
	if err != nil {
		fail(c, http.StatusUnauthorized, "sim_signin_failed", err.Error())
		return
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name: auth.Cookie, Value: id, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: secureRequest(c.Request), MaxAge: int(auth.SessionTTL / time.Second),
	})
	c.JSON(http.StatusOK, s.meBody(body.Name))
}

// secureRequest: the browser reached us over HTTPS, directly or through the
// proxy in front (Caddy terminates TLS and sets X-Forwarded-Proto). The
// session cookie is then Secure. sim-server is only reached through that
// proxy when deployed, so the header can be trusted.
func secureRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	proto, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Proto"), ",")
	return strings.EqualFold(strings.TrimSpace(proto), "https")
}

func (s *Server) logout(c *gin.Context) {
	if ck, err := c.Request.Cookie(auth.Cookie); err == nil {
		s.Auth.Logout(ck.Value)
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: auth.Cookie, Value: "", Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: secureRequest(c.Request), MaxAge: -1})
	c.Status(http.StatusNoContent)
}

func (s *Server) meBody(name string) gin.H {
	mode := "off"
	if s.Auth.On {
		mode = "on"
	}
	var who any = name
	if name == "" {
		who = nil
	}
	ok, since := s.Probe.Status()
	h := gin.H{"name": who, "auth": mode, "target": s.Target, "portal_url": s.PortalURL, "target_ok": ok, "version": version.Version, "commit": version.Commit}
	if !ok {
		h["target_down_since"] = since
	}
	return h
}

// me: name is null when the sign-in is on and nobody is signed in.
func (s *Server) me(c *gin.Context) {
	c.JSON(http.StatusOK, s.meBody(s.Auth.Who(c.Request)))
}

func failUsers(c *gin.Context, err error) {
	var he *mapper.HTTPError
	switch {
	case errors.As(err, &he):
		// mapper-server's answer as it is.
		c.Data(he.Status, "application/json", he.Body)
		c.Abort()
	case errors.Is(err, appusers.ErrNotFound):
		fail(c, http.StatusNotFound, "sim_user_not_found", err.Error())
	case errors.Is(err, appusers.ErrBadID):
		fail(c, http.StatusUnprocessableEntity, "sim_invalid", err.Error())
	default:
		fail(c, http.StatusBadGateway, "sim_target_unreachable", err.Error())
	}
}

func (s *Server) issueToken(c *gin.Context) {
	var body appusers.TokenRequest
	if !bind(c, &body) {
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	v, err := s.Users.Issue(ctx, c.Param("id"), body)
	if err != nil {
		failUsers(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func (s *Server) dropToken(c *gin.Context) {
	if err := s.Users.DropToken(c.Param("id")); err != nil {
		failUsers(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (s *Server) deleteUser(c *gin.Context) {
	if err := s.Users.Delete(c.Param("id")); err != nil {
		failUsers(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (s *Server) getUser(c *gin.Context) {
	v, err := s.Users.Get(c.Param("id"))
	if err != nil {
		failUsers(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func failSites(c *gin.Context, err error) {
	switch {
	case errors.Is(err, sites.ErrNotFound):
		fail(c, http.StatusNotFound, "sim_site_not_found", err.Error())
	case errors.Is(err, sites.ErrExists):
		fail(c, http.StatusConflict, "sim_site_exists", err.Error())
	default:
		fail(c, http.StatusUnprocessableEntity, "sim_invalid", err.Error())
	}
}

func (s *Server) createSite(c *gin.Context) {
	var body sites.Site
	if !bind(c, &body) {
		return
	}
	site, err := s.Sites.Create(body)
	if err != nil {
		failSites(c, err)
		return
	}
	c.JSON(http.StatusCreated, site)
}

// siteView is a site with its workspace's answer key and lines.
type siteView struct {
	sites.Site
	Answers []verdict.Answer `json:"answers"`
	Lines   []sites.Line     `json:"lines"`
}

func (s *Server) siteView(site sites.Site) siteView {
	lines := s.Sites.Lines(site.ExternalID)
	for i := range lines {
		lines[i].Source = nil
	}
	return siteView{Site: site, Answers: verdict.Answers(site, s.Resolver), Lines: lines}
}

func (s *Server) getSite(c *gin.Context) {
	site, err := s.Sites.Get(c.Param("id"))
	if err != nil {
		failSites(c, err)
		return
	}
	c.JSON(http.StatusOK, s.siteView(site))
}

func (s *Server) patchSite(c *gin.Context) {
	var p sites.Patch
	if !bind(c, &p) {
		return
	}
	site, err := s.Sites.Update(c.Param("id"), p)
	if err != nil {
		failSites(c, err)
		return
	}
	// The partner's name wins: mapper-server's domain takes it now (none yet: its first
	// assignment brings the name). The site is renamed here whatever mapper-server says.
	if p.Name != nil && s.Mapper != nil {
		if err := s.Mapper.RenameDomain(c.Request.Context(), site.ExternalID, site.Name); err != nil && !mapper.IsNotFound(err) {
			slog.Warn("rename on mapper-server failed", "site", site.ExternalID, "err", err)
		}
	}
	c.JSON(http.StatusOK, s.siteView(site))
}

func (s *Server) deleteSite(c *gin.Context) {
	// Devices still assigned there on mapper-server would stay stuck in a domain no site leads
	// to: take them off first (?force=true deletes anyway, for scripts).
	if c.Query("force") != "true" && s.Mapper != nil {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
		d, err := s.Mapper.Domain(ctx, c.Param("id"))
		cancel()
		if err == nil && d.Devices > 0 {
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"error": gin.H{
				"code":    "site_has_devices",
				"message": fmt.Sprintf("%d device%s still assigned to %s on mapper-server: take them off first", d.Devices, map[bool]string{true: "s are", false: " is"}[d.Devices != 1], c.Param("id")),
				"count":   d.Devices,
			}})
			return
		}
	}
	if err := s.Sites.Delete(c.Param("id")); err != nil {
		failSites(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// siteResults passes on the site's results list from mapper-server (read
// with the mapping key), for the site page's "Results · on the portal".
func (s *Server) siteResults(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
	defer cancel()
	raw, err := s.Mapper.Results(ctx, c.Param("id"))
	if err != nil {
		var he *mapper.HTTPError
		if errors.As(err, &he) {
			c.Data(he.Status, "application/json", he.Body)
			c.Abort()
			return
		}
		fail(c, http.StatusBadGateway, "sim_target_unreachable", err.Error())
		return
	}
	c.Data(http.StatusOK, "application/json", raw)
}

// siteDomain tells whether mapper-server has the site's domain yet (read with
// the mapping key: this is the backend's own check, not the app's).
func (s *Server) siteDomain(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 5*time.Second)
	defer cancel()
	d, err := s.Mapper.Domain(ctx, c.Param("id"))
	if err != nil {
		var he *mapper.HTTPError
		if errors.As(err, &he) {
			c.Data(he.Status, "application/json", he.Body)
			c.Abort()
			return
		}
		fail(c, http.StatusBadGateway, "sim_target_unreachable", err.Error())
		return
	}
	c.JSON(http.StatusOK, d)
}
