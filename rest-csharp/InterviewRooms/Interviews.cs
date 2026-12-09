// Interviews, the roles in them, and the signed links people join with.
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace InterviewRooms;

public enum Role { Lead, Interviewer, Candidate, Observer }

public sealed record Interview(string Id, DateTimeOffset StartsAt, DateTimeOffset EndsAt)
{
    /// <summary>One purpleUMe room per interview. It starts when the first person joins.</summary>
    public string Room => $"interview-{Id}";
}

public static class Roles
{
    /// <summary>
    /// The grants of each role. Interviewers and the candidate may share the
    /// screen for a coding exercise; an observer from HR only watches.
    /// </summary>
    public static Grants GrantsOf(Role role) => role switch
    {
        Role.Observer => new Grants(Publish: false, Subscribe: true, Sources: null, Message: false),
        _ => new Grants(Publish: true, Subscribe: true, Sources: ["camera", "microphone", "screen"], Message: true),
    };

    public static string Name(Role role) => role.ToString().ToLowerInvariant();

    public static bool TryParse(string s, out Role role) =>
        Enum.TryParse(s, ignoreCase: true, out role) && Enum.IsDefined(role) && s == Name(role);
}

/// <summary>
/// The interviews this process knows. In memory, for the sample: in your
/// application they come from your database.
/// </summary>
public sealed class InterviewStore
{
    private readonly ConcurrentDictionary<string, Interview> _byId = new();
    private readonly ConcurrentDictionary<string, bool> _closed = new();

    public void Add(Interview interview) => _byId[interview.Id] = interview;

    public Interview? Get(string id) => _byId.GetValueOrDefault(id);

    /// <summary>The interviews whose room has not been closed yet.</summary>
    public IEnumerable<Interview> Open => _byId.Values.Where(i => !_closed.ContainsKey(i.Id));

    public void MarkClosed(string id) => _closed[id] = true;
}

/// <summary>
/// Signed links and seats. A link is "id.role.mac": only this server can make
/// one, so a candidate cannot turn their link into an interviewer's. A seat is
/// "identity.mac": it brings the same participant back when the SDK asks for
/// a new token while reconnecting.
/// </summary>
public sealed class Signer(string key)
{
    private readonly byte[] _key = SHA256.HashData(Encoding.UTF8.GetBytes("interview-links\n" + key));

    private string Mac(params string[] parts) =>
        Convert.ToBase64String(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(string.Join('\n', parts))))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static bool Same(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

    public string Link(string interviewId, Role role) => $"{interviewId}.{Roles.Name(role)}.{Mac("link", interviewId, Roles.Name(role))}";

    /// <summary>The role of a link made for this interview, or null.</summary>
    public Role? RoleOf(string interviewId, string? link)
    {
        var parts = (link ?? "").Split('.');
        if (parts.Length != 3 || parts[0] != interviewId || !Roles.TryParse(parts[1], out var role)) return null;
        return Same(parts[2], Mac("link", interviewId, parts[1])) ? role : null;
    }

    public string Seat(string room, string identity) => $"{identity}.{Mac("seat", room, identity)}";

    /// <summary>The identity in a seat made for this room and role, or null.</summary>
    public string? IdentityOf(string room, Role role, string? seat)
    {
        var dot = (seat ?? "").LastIndexOf('.');
        if (dot < 0) return null;
        var identity = seat![..dot];
        if (!identity.StartsWith(Roles.Name(role) + "-", StringComparison.Ordinal)) return null;
        return Same(seat[(dot + 1)..], Mac("seat", room, identity)) ? identity : null;
    }
}
