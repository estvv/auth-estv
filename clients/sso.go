// Single sign-on of the estv apps: who is signed in, asked to auth-estv.
// Copied as is in each Go app; the original lives in auth-estv/clients/sso.go.
// Change the package name to the app's.
//
//	handler = sso.Require("todo", handler)
//
// Env: AUTH_INTERNAL_URL (default http://auth-backend-estv:8080),
//
//	AUTH_URL (login page, default https://auth.estv.fr),
//	AUTH_DEV_USER (dev only, APP_ENV != production: signed in as this admin).
package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"sync"
	"time"
)

type SsoUser struct {
	ID                 int    `json:"id"`
	Username           string `json:"username"`
	DisplayName        string `json:"display_name"`
	IsAdmin            bool   `json:"is_admin"`
	MustChangePassword bool   `json:"must_change_password"`
}

type ssoEntry struct {
	status int
	user   *SsoUser
	at     time.Time
}

type ssoKey struct{}

var (
	ssoCache   = map[string]ssoEntry{}
	ssoCacheMu sync.Mutex
	ssoClient  = &http.Client{Timeout: 3 * time.Second}
)

func ssoEnv(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func ssoAsk(app, token string) (int, *SsoUser) {
	ssoCacheMu.Lock()
	if e, ok := ssoCache[token]; ok && time.Since(e.at) < 30*time.Second {
		ssoCacheMu.Unlock()
		return e.status, e.user
	}
	ssoCacheMu.Unlock()

	internal := ssoEnv("AUTH_INTERNAL_URL", "http://auth-backend-estv:8080")
	req, _ := http.NewRequest("GET", internal+"/internal/session?app="+url.QueryEscape(app), nil)
	req.Header.Set("X-Estv-Session", token)
	res, err := ssoClient.Do(req)
	if err != nil {
		return http.StatusServiceUnavailable, nil
	}
	defer res.Body.Close()
	status, user := http.StatusServiceUnavailable, (*SsoUser)(nil)
	switch res.StatusCode {
	case http.StatusOK:
		var body struct {
			Data SsoUser `json:"data"`
		}
		if json.NewDecoder(res.Body).Decode(&body) == nil {
			status, user = http.StatusOK, &body.Data
		}
	case http.StatusUnauthorized, http.StatusForbidden:
		status = res.StatusCode
	}
	if status != http.StatusServiceUnavailable {
		ssoCacheMu.Lock()
		if len(ssoCache) > 1000 {
			ssoCache = map[string]ssoEntry{}
		}
		ssoCache[token] = ssoEntry{status, user, time.Now()}
		ssoCacheMu.Unlock()
	}
	return status, user
}

// SsoUserFrom gives the account of a request that went through SsoRequire.
func SsoUserFrom(r *http.Request) *SsoUser {
	u, _ := r.Context().Value(ssoKey{}).(*SsoUser)
	return u
}

// SsoRequire lets signed-in, allowed accounts through to next. Otherwise it
// answers { login } so the frontend can send the browser to the sign-in page.
func SsoRequire(app string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var status int
		var user *SsoUser
		if dev := os.Getenv("AUTH_DEV_USER"); dev != "" && os.Getenv("APP_ENV") != "production" {
			status, user = http.StatusOK, &SsoUser{Username: dev, DisplayName: dev, IsAdmin: true}
		} else if c, err := r.Cookie("estv_session"); err == nil && c.Value != "" {
			status, user = ssoAsk(app, c.Value)
		} else {
			status = http.StatusUnauthorized
		}
		if status == http.StatusOK && user != nil {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ssoKey{}, user)))
			return
		}
		messages := map[int]string{401: "Non connecté", 403: "Ton compte n’a pas accès à cette app", 503: "Service de connexion indisponible"}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(map[string]any{"success": false, "error": messages[status], "login": ssoEnv("AUTH_URL", "https://auth.estv.fr") + "/login"})
	})
}
