// Checks the Purpleume-Signature header of a delivery, as described on
// https://purpleume.com/docs/webhooks/#verify-the-signature. There is no
// purpleUMe SDK for .NET; this is the whole check.
//
//   Purpleume-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]
//   v1 = hex(HMAC-SHA256(secret, "<t>.<raw body>"))
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace WebhookReceiver;

public enum SignatureResult
{
    Valid,
    /// <summary>The header is missing or cannot be read.</summary>
    Format,
    /// <summary>No v1 value matches the body: another secret, or a changed body.</summary>
    Mismatch,
    /// <summary>The signature is right but t is more than 5 minutes from our clock.</summary>
    Expired,
}

public static class WebhookSignature
{
    public const string Header = "Purpleume-Signature";
    public static readonly TimeSpan Tolerance = TimeSpan.FromMinutes(5);
    // Two v1 values are sent while a rotated secret overlaps the old one. A
    // cap keeps a hostile header from making us compute without end.
    private const int MaxSignatures = 8;

    /// <param name="rawBody">The request body exactly as received, before any JSON parsing.</param>
    public static SignatureResult Verify(ReadOnlySpan<byte> rawBody, string? header, string secret, DateTimeOffset now)
    {
        if (string.IsNullOrEmpty(secret)) throw new ArgumentException("The webhook signing secret is empty.", nameof(secret));
        if (string.IsNullOrEmpty(header)) return SignatureResult.Format;

        string? t = null;
        var candidates = new List<byte[]>();
        foreach (var part in header.Split(','))
        {
            var item = part.Trim();
            var eq = item.IndexOf('=');
            if (eq <= 0) return SignatureResult.Format;
            var key = item[..eq];
            var value = item[(eq + 1)..];
            if (key == "t")
            {
                if (t != null) return SignatureResult.Format;
                t = value;
            }
            else if (key == "v1" && candidates.Count < MaxSignatures)
            {
                if (value.Length != 64) return SignatureResult.Format;
                try { candidates.Add(Convert.FromHexString(value)); }
                catch (FormatException) { return SignatureResult.Format; }
            }
            // Other keys (a future v2) are ignored, so this receiver keeps working.
        }
        if (t == null || candidates.Count == 0) return SignatureResult.Format;
        if (!long.TryParse(t, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var timestamp)) return SignatureResult.Format;

        // HMAC over "<t>." followed by the raw bytes. t is used as it was
        // sent, the same text the sender signed.
        var prefix = Encoding.ASCII.GetBytes(t + ".");
        var signed = new byte[prefix.Length + rawBody.Length];
        prefix.CopyTo(signed, 0);
        rawBody.CopyTo(signed.AsSpan(prefix.Length));
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);

        var matched = false;
        foreach (var candidate in candidates)
        {
            // Constant time, and no early exit.
            matched |= CryptographicOperations.FixedTimeEquals(candidate, expected);
        }
        if (!matched) return SignatureResult.Mismatch;

        // Checked after the HMAC, so a sender without the secret learns nothing about our clock.
        var age = now.ToUnixTimeSeconds() - timestamp;
        if (Math.Abs((double)age) > Tolerance.TotalSeconds) return SignatureResult.Expired;
        return SignatureResult.Valid;
    }

    /// <summary>The header purpleUMe would send for this body: for tests.</summary>
    public static string Sign(ReadOnlySpan<byte> rawBody, string secret, DateTimeOffset at)
    {
        var t = at.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        var prefix = Encoding.ASCII.GetBytes(t + ".");
        var signed = new byte[prefix.Length + rawBody.Length];
        prefix.CopyTo(signed, 0);
        rawBody.CopyTo(signed.AsSpan(prefix.Length));
        var mac = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed);
        return $"t={t},v1={Convert.ToHexString(mac).ToLowerInvariant()}";
    }
}
