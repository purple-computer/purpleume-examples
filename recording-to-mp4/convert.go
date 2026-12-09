package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// The picture of the MP4 files. A person's camera is scaled to fit and
// padded, never stretched.
const (
	mp4Width  = 1280
	mp4Height = 720
)

// person is everything recorded of one identity: their camera files and
// microphone files, in the order they started. Someone who turned the camera
// off and on, or left and came back, has several.
type person struct {
	identity string
	video    []*trackFile
	audio    []*trackFile
}

// people groups the tracks by identity, in the order people were first recorded.
func people(tracks []*trackFile) []*person {
	sorted := append([]*trackFile(nil), tracks...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].StartMS < sorted[j].StartMS })
	var list []*person
	byID := map[string]*person{}
	for _, t := range sorted {
		p := byID[t.Identity]
		if p == nil {
			p = &person{identity: t.Identity}
			byID[t.Identity] = p
			list = append(list, p)
		}
		if t.Kind == "video" {
			p.video = append(p.video, t)
		} else {
			p.audio = append(p.audio, t)
		}
	}
	return list
}

// purpleume:excerpt start
// personArgs is the ffmpeg command for one person's MP4. It is as long as
// the whole recording, so every person's file lines up with the others:
// black and silence where they had no camera or said nothing. Each track
// file is placed at the moment it started, from its name in the manifest.
func personArgs(dir string, p *person, length time.Duration, out string) []string {
	secs := strconv.FormatFloat(length.Seconds(), 'f', 3, 64)
	size := fmt.Sprintf("%d:%d", mp4Width, mp4Height)
	args := []string{"-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "color=c=black:s=" + strings.Replace(size, ":", "x", 1) + ":r=30:d=" + secs,
		"-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=" + secs}
	var graph []string
	video, audio := "[0:v]", []string{"[1:a]"}
	for i, t := range append(append([]*trackFile{}, p.video...), p.audio...) {
		in := i + 2
		args = append(args, "-i", filepath.Join(dir, "tracks", t.File))
		at := float64(t.StartMS) / 1000
		if t.Kind == "video" {
			// VP8 or H.264, in whatever size the network allowed at the time.
			graph = append(graph, fmt.Sprintf("[%d:v]setpts=PTS-STARTPTS+%.3f/TB,scale=%s:force_original_aspect_ratio=decrease,"+
				"pad=%s:(ow-iw)/2:(oh-ih)/2,setsar=1[v%d]", in, at, size, size, i),
				fmt.Sprintf("%s[v%d]overlay=eof_action=pass:repeatlast=0[o%d]", video, i, i))
			video = fmt.Sprintf("[o%d]", i)
		} else {
			// Opus; aresample fills the gaps of a muted microphone with silence.
			graph = append(graph, fmt.Sprintf("[%d:a]asetpts=PTS-STARTPTS,aresample=async=1000:first_pts=0,adelay=%d:all=1[a%d]", in, t.StartMS, i))
			audio = append(audio, fmt.Sprintf("[a%d]", i))
		}
	}
	graph = append(graph, video+"null[vout]",
		strings.Join(audio, "")+fmt.Sprintf("amix=inputs=%d:duration=first:normalize=0[aout]", len(audio)))
	return append(args, "-filter_complex", strings.Join(graph, ";"), "-map", "[vout]", "-map", "[aout]",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-f", "mp4", out)
}

// purpleume:excerpt end

// gridArgs puts the people's MP4 files side by side in one, with every
// voice mixed, using ffmpeg's xstack filter.
func gridArgs(inputs []string, out string) []string {
	n := len(inputs)
	cols := int(math.Ceil(math.Sqrt(float64(n))))
	rows := (n + cols - 1) / cols
	w, h := mp4Width/cols&^1, mp4Height/cols&^1 // even sizes for H.264
	args := []string{"-hide_banner", "-loglevel", "error", "-y"}
	var graph, layout []string
	var cells, voices string
	for i, in := range inputs {
		args = append(args, "-i", in)
		graph = append(graph, fmt.Sprintf("[%d:v]scale=%d:%d,setsar=1[c%d]", i, w, h, i))
		cells += fmt.Sprintf("[c%d]", i)
		voices += fmt.Sprintf("[%d:a]", i)
		layout = append(layout, fmt.Sprintf("%d_%d", (i%cols)*w, (i/cols)*h))
	}
	graph = append(graph,
		fmt.Sprintf("%sxstack=inputs=%d:layout=%s:fill=black,pad=%d:%d:0:0[vout]", cells, n, strings.Join(layout, "|"), w*cols, h*rows),
		fmt.Sprintf("%samix=inputs=%d:duration=longest:normalize=0[aout]", voices, n))
	return append(args, "-filter_complex", strings.Join(graph, ";"), "-map", "[vout]", "-map", "[aout]",
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-f", "mp4", out)
}

// convert writes <identity>.mp4 for every person and, with more than one,
// grid.mp4. A file appears under its name only when it is complete.
func convert(ctx context.Context, ffmpeg, dir string, tracks []*trackFile, length time.Duration) ([]string, error) {
	files := []string{}
	var made []string
	var errs []error
	for _, p := range people(tracks) {
		name := safeName(p.identity) + ".mp4"
		if err := runFFmpeg(ctx, ffmpeg, personArgs(dir, p, length, filepath.Join(dir, name+".part")), filepath.Join(dir, name)); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		files = append(files, name)
		made = append(made, filepath.Join(dir, name))
	}
	if len(made) > 1 {
		if err := runFFmpeg(ctx, ffmpeg, gridArgs(made, filepath.Join(dir, "grid.mp4.part")), filepath.Join(dir, "grid.mp4")); err != nil {
			errs = append(errs, fmt.Errorf("grid.mp4: %w", err))
		} else {
			files = append(files, "grid.mp4")
		}
	}
	return files, errors.Join(errs...)
}

// runFFmpeg runs ffmpeg, whose last argument is the .part file, and renames
// it to final when ffmpeg succeeds.
func runFFmpeg(ctx context.Context, ffmpeg string, args []string, final string) error {
	part := args[len(args)-1]
	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		_ = os.Remove(part)
		msg := strings.TrimSpace(stderr.String())
		if i := strings.LastIndex(msg, "\n"); i >= 0 {
			msg = msg[i+1:]
		}
		return fmt.Errorf("ffmpeg: %v %s", err, msg)
	}
	return os.Rename(part, final)
}
