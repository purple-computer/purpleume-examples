package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeS3 is a stand-in for the S3 API, path-style, with the calls the
// upload makes: PutObject and the three calls of a multipart upload.
type fakeS3 struct {
	t       *testing.T
	mu      sync.Mutex
	objects map[string][]byte // "bucket/key" -> body
	types   map[string]string // "bucket/key" -> Content-Type
	parts   map[string]map[int][]byte
	calls   []string
	fail    string // a key whose upload is refused
}

func newFakeS3(t *testing.T) (*fakeS3, *httptest.Server) {
	f := &fakeS3{t: t, objects: map[string][]byte{}, types: map[string]string{}, parts: map[string]map[int][]byte{}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Every request is signed with the access key from the environment.
	if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=AKIDTEST/") {
		http.Error(w, "unsigned", http.StatusForbidden)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/")
	body, _ := io.ReadAll(r.Body)
	q := r.URL.Query()
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fail != "" && strings.HasSuffix(path, f.fail) {
		http.Error(w, "<Error><Code>AccessDenied</Code></Error>", http.StatusForbidden)
		return
	}
	switch {
	case r.Method == http.MethodPut && q.Get("uploadId") == "":
		f.calls = append(f.calls, "PutObject "+path)
		f.objects[path] = body
		f.types[path] = r.Header.Get("Content-Type")
		w.Header().Set("ETag", `"etag"`)
	case r.Method == http.MethodPost && q.Has("uploads"):
		f.calls = append(f.calls, "CreateMultipartUpload "+path)
		f.parts[path] = map[int][]byte{}
		f.types[path] = r.Header.Get("Content-Type")
		fmt.Fprintf(w, `<InitiateMultipartUploadResult><Bucket>b</Bucket><Key>k</Key><UploadId>up-1</UploadId></InitiateMultipartUploadResult>`)
	case r.Method == http.MethodPut:
		n, _ := strconv.Atoi(q.Get("partNumber"))
		f.calls = append(f.calls, fmt.Sprintf("UploadPart %s %d", path, n))
		f.parts[path][n] = body
		w.Header().Set("ETag", fmt.Sprintf(`"part-%d"`, n))
	case r.Method == http.MethodPost && q.Get("uploadId") != "":
		var done struct {
			Parts []struct {
				PartNumber int
			} `xml:"Part"`
		}
		if err := xml.Unmarshal(body, &done); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		f.calls = append(f.calls, "CompleteMultipartUpload "+path)
		var nums []int
		for _, p := range done.Parts {
			nums = append(nums, p.PartNumber)
		}
		sort.Ints(nums)
		var all []byte
		for _, n := range nums {
			all = append(all, f.parts[path][n]...)
		}
		f.objects[path] = all
		fmt.Fprintf(w, `<CompleteMultipartUploadResult><Bucket>b</Bucket><Key>k</Key><ETag>"all"</ETag></CompleteMultipartUploadResult>`)
	default:
		http.Error(w, "unexpected "+r.Method+" "+r.URL.String(), http.StatusNotImplemented)
	}
}

// testBucket points the uploader at the fake, with a test access key.
func testBucket(t *testing.T, endpoint string) *bucket {
	t.Setenv("AWS_ACCESS_KEY_ID", "AKIDTEST")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "secret")
	t.Setenv("AWS_CONFIG_FILE", filepath.Join(t.TempDir(), "none"))
	t.Setenv("AWS_SHARED_CREDENTIALS_FILE", filepath.Join(t.TempDir(), "none"))
	b, err := newBucket(context.Background(), bucketConfig{bucket: "recs", region: "auto", endpoint: endpoint, prefix: "recordings/"})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// writeSession writes the files of a recorded session, as record does.
func writeSession(t *testing.T, sizes map[string]int) (string, *manifest) {
	dir := t.TempDir()
	m := &manifest{Room: "standup", Session: sessionName(time.Date(2026, 12, 9, 10, 15, 0, 0, time.UTC))}
	for name, size := range sizes {
		if err := os.WriteFile(filepath.Join(dir, name), bytes.Repeat([]byte{byte(len(name))}, size), 0o644); err != nil {
			t.Fatal(err)
		}
		kind := "video"
		if strings.HasSuffix(name, "-audio.mkv") {
			kind = "audio"
		}
		m.Files = append(m.Files, trackFile{File: name, Kind: kind, Bytes: int64(size)})
	}
	sort.Slice(m.Files, func(i, j int) bool { return m.Files[i].File < m.Files[j].File })
	b, _ := json.Marshal(m)
	if err := os.WriteFile(filepath.Join(dir, "manifest.json"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	return dir, m
}

func TestUploadSendsEveryFileThenTheManifest(t *testing.T) {
	fake, srv := newFakeS3(t)
	b := testBucket(t, srv.URL)
	dir, m := writeSession(t, map[string]int{
		"000120-alice-microphone-audio.mkv": 3000,
		"000450-alice-camera-video.mkv":     9 << 20, // above 8 MiB: in parts
	})
	keys, err := b.upload(context.Background(), dir, m)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"recordings/standup/20261209T101500Z/000120-alice-microphone-audio.mkv",
		"recordings/standup/20261209T101500Z/000450-alice-camera-video.mkv",
		"recordings/standup/20261209T101500Z/manifest.json",
	}
	if strings.Join(keys, "\n") != strings.Join(want, "\n") {
		t.Fatalf("keys:\n%s", strings.Join(keys, "\n"))
	}
	for _, key := range want {
		got := fake.objects["recs/"+key]
		local, _ := os.ReadFile(filepath.Join(dir, filepath.Base(key)))
		if !bytes.Equal(got, local) {
			t.Fatalf("%s: %d bytes in the bucket, %d on disk", key, len(got), len(local))
		}
	}
	if ct := fake.types["recs/"+want[0]]; ct != "audio/x-matroska" {
		t.Fatalf("Content-Type %q", ct)
	}
	if ct := fake.types["recs/"+want[1]]; ct != "video/x-matroska" {
		t.Fatalf("Content-Type %q", ct)
	}
	if ct := fake.types["recs/"+want[2]]; ct != "application/json" {
		t.Fatalf("manifest Content-Type %q", ct)
	}
	calls := strings.Join(fake.calls, "\n")
	for _, c := range []string{
		"PutObject recs/" + want[0],
		"CreateMultipartUpload recs/" + want[1],
		"UploadPart recs/" + want[1] + " 2",
		"CompleteMultipartUpload recs/" + want[1],
	} {
		if !strings.Contains(calls, c) {
			t.Fatalf("no %q in\n%s", c, calls)
		}
	}
	// The manifest goes last: once it is there, the session is complete.
	if last := fake.calls[len(fake.calls)-1]; last != "PutObject recs/"+want[2] {
		t.Fatalf("last call %q", last)
	}
}

func TestUploadStopsAtTheFirstFailure(t *testing.T) {
	fake, srv := newFakeS3(t)
	fake.fail = "camera-video.mkv"
	b := testBucket(t, srv.URL)
	dir, m := writeSession(t, map[string]int{"000450-alice-camera-video.mkv": 100})
	if _, err := b.upload(context.Background(), dir, m); err == nil {
		t.Fatal("no error")
	}
	if _, ok := fake.objects["recs/recordings/standup/20261209T101500Z/manifest.json"]; ok {
		t.Fatal("the manifest was uploaded for an incomplete session")
	}
}

func TestUploadRefusesNamesWithSlashes(t *testing.T) {
	_, srv := newFakeS3(t)
	b := testBucket(t, srv.URL)
	dir, m := writeSession(t, nil)
	m.Files = []trackFile{{File: "../x.mkv"}}
	if _, err := b.upload(context.Background(), dir, m); err == nil {
		t.Fatal("no error")
	}
}
