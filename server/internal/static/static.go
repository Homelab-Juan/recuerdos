// Package static embeds the built web app (web/dist, copied here by
// `make static-sync`). Only a .gitkeep placeholder is committed so the
// server builds before the web build exists; the generated copy is ignored.
package static

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var distFS embed.FS

// FS returns the embedded web build rooted at dist/.
func FS() fs.FS {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		panic(err)
	}
	return sub
}
