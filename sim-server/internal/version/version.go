// Package version is the simulator's version and commit, set when it is built: the image build
// passes them with -ldflags "-X feed-mapper-sim/internal/version.Version=0.1.0 -X
// feed-mapper-sim/internal/version.Commit=9aea838". A plain go build has "dev" for both.
package version

// Version is sim-web's package.json version the image was built with.
var Version = "dev"

// Commit is the short commit it was built from, -dirty with uncommitted changes.
var Commit = "dev"
