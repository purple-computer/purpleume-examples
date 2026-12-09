package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// The "GET Object" example of the Amazon S3 documentation for Signature
// Version 4: the same request must give the same signature.
func TestSignMatchesTheAWSExample(t *testing.T) {
	b := &bucket{accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1"}
	req, _ := http.NewRequest(http.MethodGet, "https://examplebucket.s3.amazonaws.com/test.txt", nil)
	req.Header.Set("Range", "bytes=0-9")
	req.Header.Set("X-Amz-Content-Sha256", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
	req.Header.Set("X-Amz-Date", "20130524T000000Z")
	b.sign(req)
	want := "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
		"SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
		"Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
	if got := req.Header.Get("Authorization"); got != want {
		t.Fatalf("Authorization =\n%s\nwant\n%s", got, want)
	}
}

// fakeS3 is a stand-in for R2's S3 API: it keeps objects in memory and
// records the order of the requests.
type fakeS3 struct {
	mu      sync.Mutex
	objects map[string]fakeObject
	log     []string
	fail    bool
}

type fakeObject struct {
	body               []byte
	contentType, cache string
}

func newFakeS3() (*fakeS3, *httptest.Server) {
	f := &fakeS3{objects: map[string]fakeObject{}}
	return f, httptest.NewServer(f)
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=test-key/") || !strings.Contains(auth, "/auto/s3/aws4_request") ||
		r.Header.Get("X-Amz-Content-Sha256") == "" {
		http.Error(w, "AccessDenied", http.StatusForbidden)
		return
	}
	if f.fail {
		http.Error(w, "InternalError", http.StatusInternalServerError)
		return
	}
	f.log = append(f.log, r.Method+" "+r.URL.Path)
	switch r.Method {
	case http.MethodPut:
		body, _ := io.ReadAll(r.Body)
		f.objects[r.URL.Path] = fakeObject{body, r.Header.Get("Content-Type"), r.Header.Get("Cache-Control")}
	case http.MethodDelete:
		delete(f.objects, r.URL.Path)
		w.WriteHeader(http.StatusNoContent)
	}
}

func testBucket(url string) *bucket {
	b := newBucket(url, "streams", "test-key", "test-secret")
	b.now = func() time.Time { return time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC) }
	return b
}

func TestPutAndDelete(t *testing.T) {
	f, srv := newFakeS3()
	defer srv.Close()
	b := testBucket(srv.URL)
	if err := b.put(context.Background(), "live/stage/a b.ts", []byte("ts"), "video/mp2t", "public, max-age=31536000, immutable"); err != nil {
		t.Fatal(err)
	}
	o, ok := f.objects["/streams/live/stage/a b.ts"]
	if !ok || string(o.body) != "ts" || o.contentType != "video/mp2t" || !strings.Contains(o.cache, "immutable") {
		t.Fatalf("objects = %v", f.objects)
	}
	if err := b.delete(context.Background(), "live/stage/a b.ts"); err != nil {
		t.Fatal(err)
	}
	if len(f.objects) != 0 {
		t.Fatalf("not deleted: %v", f.objects)
	}
	f.fail = true
	if err := b.put(context.Background(), "x", nil, "text/plain", "no-store"); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("err = %v", err)
	}
}
