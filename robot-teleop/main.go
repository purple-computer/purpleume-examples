// Command robot-teleop is the server of the robot teleoperation example: it
// serves the operator page and signs the connection tokens, for the robot
// and for the operators. The program on the robot is in robot/.
//
//	go run .            then open http://localhost:8080
//
// POST /api/robot-token checks ROBOT_PASSCODE and signs the robot's token.
// POST /api/token checks OPERATOR_PASSCODE and signs an operator's token:
// the one who drives may send messages, those who watch may not. See README.md.
package main

import (
	"bufio"
	"context"
	_ "embed"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	purpleume "github.com/purple-computer/purpleume-go-sdk"
)

//go:embed index.html
var indexPage []byte

type config struct {
	secret, operatorPasscode, robotPasscode, port string
}

func readConfig() config {
	return config{
		secret:           os.Getenv("PURPLEUME_API_SECRET"),
		operatorPasscode: os.Getenv("OPERATOR_PASSCODE"),
		robotPasscode:    os.Getenv("ROBOT_PASSCODE"),
		port:             envOr("PORT", "8080"),
	}
}

// check reports what is missing before tokens can be signed.
func (c config) check() error {
	switch {
	case c.secret == "":
		return errors.New("set PURPLEUME_API_SECRET (see .env.example)")
	case len(c.operatorPasscode) < 12:
		return errors.New("set OPERATOR_PASSCODE to 12 or more characters")
	case len(c.robotPasscode) < 12:
		return errors.New("set ROBOT_PASSCODE to 12 or more characters")
	case c.operatorPasscode == c.robotPasscode:
		return errors.New("OPERATOR_PASSCODE and ROBOT_PASSCODE must differ")
	}
	if _, err := purpleume.KeyIDFromSecret(c.secret); err != nil {
		return errors.New("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
	}
	return nil
}

func main() {
	log.SetFlags(log.Ltime)
	loadDotEnv(".env")
	cfg := readConfig()
	var srv *server
	if err := cfg.check(); err != nil {
		// Keep answering /healthz, so the container starts; the token routes
		// answer 500 and say what is missing.
		log.Print(err)
		srv = newServer(cfg, nil, nil)
	} else {
		client, err := purpleume.NewClient(cfg.secret)
		if err != nil {
			log.Fatal(err)
		}
		srv = newServer(cfg, purpleume.NewTokenMinter(cfg.secret), restPresence(client))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	httpServer := &http.Server{
		Addr:              net.JoinHostPort("", cfg.port),
		Handler:           srv.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		log.Printf("listening on http://localhost:%s", cfg.port)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdown)
}

// restPresence asks the REST API whether an identity is in a room. A room
// that is not open is not found: nobody is in it.
func restPresence(client *purpleume.Client) presenceFunc {
	return func(ctx context.Context, room, identity string) (bool, error) {
		for p, err := range client.Participants.ListAll(ctx, room, nil) {
			var apiErr *purpleume.APIError
			if errors.As(err, &apiErr) && apiErr.Code == purpleume.CodeNotFound {
				return false, nil
			}
			if err != nil {
				return false, err
			}
			if p.Identity == identity {
				return true, nil
			}
		}
		return false, nil
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// loadDotEnv sets the variables of a .env file that are not set already.
// A missing file is fine: the variables can come from the environment.
func loadDotEnv(name string) {
	f, err := os.Open(name)
	if err != nil {
		return
	}
	defer f.Close()
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		line := strings.TrimSpace(lines.Text())
		key, value, ok := strings.Cut(line, "=")
		if !ok || strings.HasPrefix(line, "#") {
			continue
		}
		key = strings.TrimSpace(key)
		if _, set := os.LookupEnv(key); !set {
			_ = os.Setenv(key, strings.Trim(strings.TrimSpace(value), `"'`))
		}
	}
}
