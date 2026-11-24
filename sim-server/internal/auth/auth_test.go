package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLogin(t *testing.T) {
	h, err := Hash("secret")
	if err != nil {
		t.Fatal(err)
	}
	users, err := ParseUsers("chong:" + h)
	if err != nil {
		t.Fatal(err)
	}
	a := New(true, users)
	if _, err := a.Login("chong", "nope"); err != ErrWrong {
		t.Fatalf("wrong password: %v", err)
	}
	if _, err := a.Login("nobody", "secret"); err != ErrWrong {
		t.Fatalf("unknown name: %v", err)
	}
	id, err := a.Login("chong", "secret")
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	if a.Who(r) != "" {
		t.Fatal("signed in without a cookie")
	}
	r.AddCookie(&http.Cookie{Name: Cookie, Value: id})
	if a.Who(r) != "chong" {
		t.Fatal("cookie not accepted")
	}
	a.Logout(id)
	if a.Who(r) != "" {
		t.Fatal("still signed in after logout")
	}
	if New(false, nil).Who(httptest.NewRequest(http.MethodGet, "/", nil)) != "local" {
		t.Fatal("off is not local")
	}
}

func TestParseUsers(t *testing.T) {
	for _, bad := range []string{"", "chong", "chong:plain", ":$2a$x"} {
		if _, err := ParseUsers(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
}
