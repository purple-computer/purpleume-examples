package main

import (
	"encoding/json"
	"errors"
	"log"
	"math"
	"sync"
	"time"
)

// Command is what the operator page sends on the cmd topic: the velocity to
// drive at now, each from -1 to 1. Absolute values, not increments, so a
// message that arrives late or not at all does not add up.
type Command struct {
	Linear  float64 `json:"linear"`  // forward (+) and back (-)
	Angular float64 `json:"angular"` // left (+) and right (-)
}

// ParseCommand reads a command and keeps it within -1 and 1. The payload was
// written on somebody else's device: anything else is refused.
func ParseCommand(payload string) (Command, error) {
	var c Command
	if err := json.Unmarshal([]byte(payload), &c); err != nil {
		return Command{}, errors.New("not a command")
	}
	for _, v := range []float64{c.Linear, c.Angular} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return Command{}, errors.New("not a number")
		}
	}
	c.Linear = max(-1, min(1, c.Linear))
	c.Angular = max(-1, min(1, c.Angular))
	return c, nil
}

// Motor drives the wheels. Replace LogMotor with your motor controller: a
// serial port, a CAN bus, GPIO PWM, or a ROS topic.
type Motor interface {
	Drive(linear, angular float64)
	Stop(reason string)
}

// LogMotor stands in for real motors: it writes what it would do.
type LogMotor struct{ Log *log.Logger }

func (m LogMotor) Drive(linear, angular float64) {
	m.Log.Printf("motor: linear %+.2f angular %+.2f", linear, angular)
}

func (m LogMotor) Stop(reason string) { m.Log.Printf("motor: stop (%s)", reason) }

// Telemetry is what the robot sends on the telemetry topic.
type Telemetry struct {
	Linear     float64 `json:"linear"`
	Angular    float64 `json:"angular"`
	Stopped    bool    `json:"stopped"`
	Reason     string  `json:"reason,omitempty"`     // why it is stopped
	Controller string  `json:"controller,omitempty"` // identity whose commands it follows
	UptimeS    int64   `json:"uptimeS"`
}

// Driver turns commands into motor calls and stops the motors when commands
// stop coming. Safe for concurrent use: messages, events and the watchdog
// call it from different goroutines.
type Driver struct {
	motor   Motor
	timeout time.Duration
	now     func() time.Time
	started time.Time

	mu         sync.Mutex
	last       time.Time // when the last command arrived
	controller string    // the first sender is followed until they leave
	paused     bool      // the room is reconnecting
	stopped    bool
	reason     string
	linear     float64
	angular    float64
}

// NewDriver returns a driver that stops the motors timeout after the last
// command.
func NewDriver(m Motor, timeout time.Duration) *Driver {
	d := &Driver{motor: m, timeout: timeout, now: time.Now, stopped: true, reason: "no operator"}
	d.started = d.now()
	return d
}

// Command handles a message on the cmd topic from identity. Only the server
// can say who sent a message; the robot follows the first sender and ignores
// others until that one leaves. The token server gives the message grant to
// one driver only, so a second sender is not expected.
func (d *Driver) Command(from, payload string) error {
	c, err := ParseCommand(payload)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.paused {
		return errors.New("reconnecting: command ignored")
	}
	if d.controller == "" {
		d.controller = from
	}
	if from != d.controller {
		return errors.New(from + " is not the controller: command ignored")
	}
	d.last = d.now()
	if c == (Command{}) {
		d.stopLocked("operator released the controls")
		return nil
	}
	d.stopped, d.reason = false, ""
	d.linear, d.angular = c.Linear, c.Angular
	d.motor.Drive(c.Linear, c.Angular)
	return nil
}

// Tick is the watchdog: call it often (every 50 to 100 ms). It stops the
// motors when the last command is older than the timeout.
func (d *Driver) Tick() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !d.stopped && d.now().Sub(d.last) > d.timeout {
		d.stopLocked("no command for " + d.timeout.String())
	}
}

// Pause stops the motors while the room reconnects; Resume lets commands in again.
func (d *Driver) Pause(reason string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.paused = true
	d.stopLocked(reason)
}

func (d *Driver) Resume() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.paused = false
}

// Left is called when a participant leaves. When it is the controller, the
// motors stop and the next sender becomes the controller.
func (d *Driver) Left(identity string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if identity == d.controller {
		d.controller = ""
		d.stopLocked("operator left")
	}
}

func (d *Driver) stopLocked(reason string) {
	wasStopped := d.stopped
	d.stopped, d.reason = true, reason
	d.linear, d.angular = 0, 0
	if !wasStopped {
		d.motor.Stop(reason)
	}
}

// Telemetry is the state to report.
func (d *Driver) Telemetry() Telemetry {
	d.mu.Lock()
	defer d.mu.Unlock()
	return Telemetry{
		Linear: d.linear, Angular: d.angular, Stopped: d.stopped, Reason: d.reason,
		Controller: d.controller, UptimeS: int64(d.now().Sub(d.started).Seconds()),
	}
}
