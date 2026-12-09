package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/feature/s3/transfermanager"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// bucketConfig says where the recordings go. For Amazon S3, leave endpoint
// empty. For Cloudflare R2, the endpoint is
// https://<account id>.r2.cloudflarestorage.com and the region is auto.
type bucketConfig struct {
	bucket, region, endpoint, prefix string
}

// bucket uploads the files of a session.
type bucket struct {
	cfg      bucketConfig
	uploader *transfermanager.Client
}

// newBucket creates the S3 client. The access key comes from the usual AWS
// variables (AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY), or from the role
// of the machine on AWS.
func newBucket(ctx context.Context, c bucketConfig) (*bucket, error) {
	awsCfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(c.region))
	if err != nil {
		return nil, err
	}
	client := s3.NewFromConfig(awsCfg, func(o *s3.Options) {
		if c.endpoint != "" {
			o.BaseEndpoint = aws.String(c.endpoint)
			o.UsePathStyle = true
		}
		// Checksums only where S3 requires them: R2 and other S3-compatible
		// stores do not all accept the newer ones the SDK sends by default.
		o.RequestChecksumCalculation = aws.RequestChecksumCalculationWhenRequired
		o.ResponseChecksumValidation = aws.ResponseChecksumValidationWhenRequired
	})
	// Files above 8 MiB go up in parts, four at a time; a failed part is
	// sent again, not the whole file.
	up := transfermanager.New(client, func(o *transfermanager.Options) {
		o.PartSizeBytes = 8 << 20
		o.MultipartUploadThreshold = 8 << 20
		o.Concurrency = 4
		o.RequestChecksumCalculation = aws.RequestChecksumCalculationWhenRequired
	})
	return &bucket{cfg: c, uploader: up}, nil
}

// upload sends every file of the manifest, then the manifest itself, and
// returns the keys. The files stay on disk when anything fails.
func (b *bucket) upload(ctx context.Context, dir string, m *manifest) ([]string, error) {
	var keys []string
	for _, f := range m.Files {
		contentType := "video/x-matroska"
		if f.Kind == "audio" {
			contentType = "audio/x-matroska"
		}
		key, err := b.put(ctx, dir, m, f.File, contentType)
		if err != nil {
			return keys, err
		}
		keys = append(keys, key)
	}
	key, err := b.put(ctx, dir, m, "manifest.json", "application/json")
	if err != nil {
		return keys, err
	}
	return append(keys, key), nil
}

func (b *bucket) put(ctx context.Context, dir string, m *manifest, name, contentType string) (string, error) {
	if strings.ContainsAny(name, `/\`) {
		return "", fmt.Errorf("bad file name %q", name)
	}
	f, err := os.Open(filepath.Join(dir, name))
	if err != nil {
		return "", err
	}
	defer f.Close()
	key := objectKey(b.cfg.prefix, m.Room, m.Session, name)
	_, err = b.uploader.UploadObject(ctx, &transfermanager.UploadObjectInput{
		Bucket:      aws.String(b.cfg.bucket),
		Key:         aws.String(key),
		Body:        f,
		ContentType: aws.String(contentType),
	})
	if err != nil {
		return "", fmt.Errorf("upload %s: %w", key, err)
	}
	return key, nil
}
