package training

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

// Token is the minimum preloaded Speediance session material. Email and
// password are never persisted by Recuerdos.
type Token struct {
	Token  string `json:"token"`
	UserID string `json:"user_id"`
}

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// TokenStore persists one 0600 JSON token file per connection outside SQLite.
type TokenStore struct {
	Dir string
}

func (s *TokenStore) path(id string) (string, error) {
	if !uuidRe.MatchString(id) {
		return "", fmt.Errorf("%w: invalid connection id", ErrValidation)
	}
	return filepath.Join(s.Dir, "speediance", id, "token.json"), nil
}

func (s *TokenStore) Put(id string, tok Token) error {
	p, err := s.path(id)
	if err != nil {
		return err
	}
	return s.putAt(p, tok)
}

func (s *TokenStore) putAt(p string, tok Token) error {
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	b, err := json.Marshal(tok)
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(b); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Chmod(0o600); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, p)
}

func (s *TokenStore) Get(id string) (Token, error) {
	p, err := s.path(id)
	if err != nil {
		return Token{}, err
	}
	info, err := os.Stat(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Token{}, ErrAuthExpired
		}
		return Token{}, err
	}
	if info.Mode().Perm()&0o077 != 0 {
		return Token{}, fmt.Errorf("%w: token file permissions are too broad", ErrValidation)
	}
	b, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Token{}, ErrAuthExpired
		}
		return Token{}, err
	}
	var tok Token
	if err := json.Unmarshal(b, &tok); err != nil || tok.Token == "" || tok.UserID == "" {
		return Token{}, ErrAuthExpired
	}
	return tok, nil
}

func (s *TokenStore) Delete(id string) error {
	p, err := s.path(id)
	if err != nil {
		return err
	}
	err = os.Remove(p)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
