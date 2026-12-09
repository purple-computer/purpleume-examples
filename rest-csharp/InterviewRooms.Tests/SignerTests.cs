using InterviewRooms;
using Xunit;

public sealed class SignerTests
{
    private readonly Signer _signer = new("pum_sk_test");

    [Fact]
    public void A_link_gives_back_its_role_for_its_interview_only()
    {
        var link = _signer.Link("abc123", Role.Candidate);
        Assert.Equal(Role.Candidate, _signer.RoleOf("abc123", link));
        Assert.Null(_signer.RoleOf("other", link));
        Assert.Null(_signer.RoleOf("abc123", link.Replace(".candidate.", ".lead.")));
        Assert.Null(_signer.RoleOf("abc123", link + "x"));
        Assert.Null(_signer.RoleOf("abc123", "abc123.1." + link.Split('.')[2]));
        Assert.Null(_signer.RoleOf("abc123", null));
        Assert.Null(new Signer("pum_sk_other").RoleOf("abc123", link));
    }

    [Fact]
    public void A_seat_is_for_one_room_and_one_role()
    {
        var seat = _signer.Seat("interview-abc", "candidate-1");
        Assert.Equal("candidate-1", _signer.IdentityOf("interview-abc", Role.Candidate, seat));
        Assert.Null(_signer.IdentityOf("interview-other", Role.Candidate, seat));
        Assert.Null(_signer.IdentityOf("interview-abc", Role.Lead, seat));
        Assert.Null(_signer.IdentityOf("interview-abc", Role.Candidate, "candidate-1"));
    }

    [Fact]
    public void Grants_by_role()
    {
        Assert.False(Roles.GrantsOf(Role.Observer).Publish);
        Assert.Equal(new[] { "camera", "microphone", "screen" }, Roles.GrantsOf(Role.Candidate).Sources);
        Assert.True(Roles.GrantsOf(Role.Lead).Message);
    }
}
