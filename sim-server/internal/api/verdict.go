package api

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/verdict"
)

// verdictFail maps the verdict service's errors; mapper-server's 404 is ours.
func verdictFail(c *gin.Context, err error) {
	var nd *verdict.NotDone
	var h *mapper.HTTPError
	switch {
	case errors.Is(err, verdict.ErrNoRecord):
		fail(c, http.StatusNotFound, "sim_no_record", err.Error())
	case errors.As(err, &nd):
		c.JSON(http.StatusAccepted, gin.H{"state": nd.State})
	case mapper.IsNotFound(err):
		fail(c, http.StatusNotFound, "sim_run_not_found", "mapper-server has no such run")
	case errors.As(err, &h):
		fail(c, http.StatusBadGateway, "sim_mapper_error", h.Error())
	default:
		fail(c, http.StatusBadGateway, "sim_mapper_unreachable", err.Error())
	}
}

func (s *Server) runVerdict(c *gin.Context) {
	v, err := s.Verdicts.Run(c.Request.Context(), c.Param("domain"), c.Param("run"))
	if err != nil {
		verdictFail(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

// domainVerdicts: ?domain= (required), ?limit= (default 50, at most 200).
func (s *Server) domainVerdicts(c *gin.Context) {
	domain := c.Query("domain")
	if domain == "" {
		fail(c, http.StatusBadRequest, "sim_query_invalid", "domain is required")
		return
	}
	limit := 50
	if v := c.Query("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 200 {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "limit is 1–200")
			return
		}
		limit = n
	}
	list, err := s.Verdicts.Domain(c.Request.Context(), domain, limit)
	if err != nil {
		verdictFail(c, err)
		return
	}
	c.JSON(http.StatusOK, list)
}
