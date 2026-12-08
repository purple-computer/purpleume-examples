using System.Text;
using WebhookReceiver;
using Xunit;

public class SignatureTests
{
    private const string Secret = "whsec_test_csharp";
    private static readonly DateTimeOffset Now = DateTimeOffset.FromUnixTimeSeconds(1_794_787_200);
    private static readonly byte[] Body = Encoding.UTF8.GetBytes("""{"id":"evt_1","type":"webhook.test","created":1794787200,"data":{"message":"hello"}}""");

    [Fact]
    public void A_delivery_signed_with_the_secret_is_valid()
    {
        var header = WebhookSignature.Sign(Body, Secret, Now);
        Assert.Equal(SignatureResult.Valid, WebhookSignature.Verify(Body, header, Secret, Now));
    }

    [Fact]
    public void It_matches_the_documented_formula()
    {
        // v1 = hex(HMAC-SHA256(secret, "<t>.<raw body>")), computed separately.
        var mac = System.Security.Cryptography.HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret), Encoding.UTF8.GetBytes("1794787200." + Encoding.UTF8.GetString(Body)));
        var header = "t=1794787200,v1=" + Convert.ToHexString(mac).ToLowerInvariant();
        Assert.Equal(SignatureResult.Valid, WebhookSignature.Verify(Body, header, Secret, Now));
    }

    [Fact]
    public void During_a_rotation_either_v1_may_match()
    {
        var old = WebhookSignature.Sign(Body, "whsec_old", Now);
        var current = WebhookSignature.Sign(Body, Secret, Now);
        var header = $"{old}, v1={current.Split("v1=")[1]}";
        Assert.Equal(SignatureResult.Valid, WebhookSignature.Verify(Body, header, Secret, Now));
    }

    [Fact]
    public void Another_secret_or_a_changed_body_does_not_match()
    {
        Assert.Equal(SignatureResult.Mismatch, WebhookSignature.Verify(Body, WebhookSignature.Sign(Body, "whsec_other", Now), Secret, Now));
        // The same JSON written again with other spacing: other bytes.
        var reencoded = Encoding.UTF8.GetBytes("""{ "id": "evt_1", "type": "webhook.test", "created": 1794787200, "data": { "message": "hello" } }""");
        Assert.Equal(SignatureResult.Mismatch, WebhookSignature.Verify(reencoded, WebhookSignature.Sign(Body, Secret, Now), Secret, Now));
    }

    [Theory]
    [InlineData(-301)]
    [InlineData(301)]
    public void A_timestamp_more_than_five_minutes_away_is_expired(int offsetSeconds)
    {
        var header = WebhookSignature.Sign(Body, Secret, Now.AddSeconds(offsetSeconds));
        Assert.Equal(SignatureResult.Expired, WebhookSignature.Verify(Body, header, Secret, Now));
    }

    [Fact]
    public void Five_minutes_is_still_accepted()
    {
        Assert.Equal(SignatureResult.Valid, WebhookSignature.Verify(Body, WebhookSignature.Sign(Body, Secret, Now.AddSeconds(-300)), Secret, Now));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("t=1794787200")]
    [InlineData("v1=00")]
    [InlineData("t=abc,v1=0000000000000000000000000000000000000000000000000000000000000000")]
    [InlineData("t=1794787200,v1=zz00000000000000000000000000000000000000000000000000000000000000")]
    [InlineData("t=1,t=2,v1=0000000000000000000000000000000000000000000000000000000000000000")]
    [InlineData("garbage")]
    public void A_malformed_header_is_refused(string? header)
    {
        Assert.Equal(SignatureResult.Format, WebhookSignature.Verify(Body, header, Secret, Now));
    }

    [Fact]
    public void An_empty_secret_is_a_configuration_error()
    {
        Assert.Throws<ArgumentException>(() => WebhookSignature.Verify(Body, "t=1,v1=00", "", Now));
    }
}
