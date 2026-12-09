package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

// bucket writes objects to an S3-compatible bucket, such as Cloudflare R2,
// with requests signed by AWS Signature Version 4. Only PUT and DELETE are
// needed, so this program carries its own small client instead of an SDK.
type bucket struct {
	endpoint  string // https://<account id>.r2.cloudflarestorage.com
	name      string
	accessKey string
	secretKey string
	region    string // "auto" for R2
	http      *http.Client
	now       func() time.Time
}

func newBucket(endpoint, name, accessKey, secretKey string) *bucket {
	return &bucket{endpoint: strings.TrimRight(endpoint, "/"), name: name, accessKey: accessKey, secretKey: secretKey,
		region: "auto", http: &http.Client{Timeout: 30 * time.Second}, now: time.Now}
}

// objectURL is the path-style address of a key: <endpoint>/<bucket>/<key>.
func (b *bucket) objectURL(key string) string {
	return b.endpoint + "/" + uriEncode(b.name) + "/" + uriEncode(key)
}

// put stores an object with the headers a player and a CDN need.
func (b *bucket) put(ctx context.Context, key string, body []byte, contentType, cacheControl string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, b.objectURL(key), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Cache-Control", cacheControl)
	return b.do(req, body)
}

// delete removes an object. A key that does not exist is fine.
func (b *bucket) delete(ctx context.Context, key string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, b.objectURL(key), nil)
	if err != nil {
		return err
	}
	return b.do(req, nil)
}

func (b *bucket) do(req *http.Request, body []byte) error {
	sum := sha256.Sum256(body)
	req.Header.Set("X-Amz-Content-Sha256", hex.EncodeToString(sum[:]))
	req.Header.Set("X-Amz-Date", b.now().UTC().Format("20060102T150405Z"))
	b.sign(req)
	res, err := b.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 && !(req.Method == http.MethodDelete && res.StatusCode == http.StatusNotFound) {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		return fmt.Errorf("%s %s: %d %s", req.Method, req.URL.Path, res.StatusCode, bytes.TrimSpace(msg))
	}
	return nil
}

// sign adds the Authorization header of Signature Version 4. Every header
// set on the request is signed, and the host. X-Amz-Date and
// X-Amz-Content-Sha256 must be set before.
func (b *bucket) sign(req *http.Request) {
	amzDate := req.Header.Get("X-Amz-Date")
	day := amzDate[:8]
	headers := map[string]string{"host": req.URL.Host}
	for k, v := range req.Header {
		headers[strings.ToLower(k)] = strings.TrimSpace(strings.Join(v, ","))
	}
	names := make([]string, 0, len(headers))
	for k := range headers {
		names = append(names, k)
	}
	sort.Strings(names)
	var canonHeaders strings.Builder
	for _, k := range names {
		canonHeaders.WriteString(k + ":" + headers[k] + "\n")
	}
	signed := strings.Join(names, ";")
	path := req.URL.EscapedPath()
	if path == "" {
		path = "/"
	}
	canonical := strings.Join([]string{req.Method, path, canonicalQuery(req.URL.Query()), canonHeaders.String(), signed,
		req.Header.Get("X-Amz-Content-Sha256")}, "\n")
	scope := day + "/" + b.region + "/s3/aws4_request"
	hash := sha256.Sum256([]byte(canonical))
	toSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(hash[:])
	key := hmacSHA256([]byte("AWS4"+b.secretKey), day)
	for _, part := range []string{b.region, "s3", "aws4_request"} {
		key = hmacSHA256(key, part)
	}
	sig := hex.EncodeToString(hmacSHA256(key, toSign))
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+b.accessKey+"/"+scope+", SignedHeaders="+signed+", Signature="+sig)
}

func hmacSHA256(key []byte, data string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(data))
	return m.Sum(nil)
}

func canonicalQuery(q url.Values) string {
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var parts []string
	for _, k := range keys {
		for _, v := range q[k] {
			parts = append(parts, queryEncode(k)+"="+queryEncode(v))
		}
	}
	return strings.Join(parts, "&")
}

func queryEncode(s string) string { return strings.ReplaceAll(uriEncode(s), "/", "%2F") }

// uriEncode encodes like S3 expects: everything but A-Z a-z 0-9 - _ . ~ and
// the slashes between the parts of a key.
func uriEncode(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		switch {
		case 'A' <= c && c <= 'Z', 'a' <= c && c <= 'z', '0' <= c && c <= '9', c == '-', c == '_', c == '.', c == '~', c == '/':
			b.WriteByte(c)
		default:
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}
