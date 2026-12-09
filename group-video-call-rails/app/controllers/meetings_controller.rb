# Meeting links, the lobby's name and the tokens. The host passcode stands in
# for your sign-in; the attendee is a signed, encrypted cookie.
class MeetingsController < ApplicationController
  # Seconds a token can be used to join. People already in the meeting stay connected.
  TOKEN_TTL = 600
  # Written out: a token without grants allows everything. Screen share needs
  # "screen" in sources; nobody here sends messages.
  GRANTS = { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => false }.freeze
  COOKIE = :attendee

  before_action :require_secret, except: :new
  before_action :find_meeting, only: %i[show join token]
  after_action -> { response.headers["Cache-Control"] = "no-store" }, only: %i[join token]

  # GET /: the form for a new meeting link.
  def new; end

  # POST /meetings: a new meeting link. In your app, signed-in users create meetings.
  def create
    passcode = ENV.fetch("HOST_PASSCODE", "")
    if passcode.length < 12
      return render_new("Set HOST_PASSCODE to at least 12 characters (see .env.example).", :internal_server_error)
    end
    return render_new("Wrong passcode.", :forbidden) unless same_passcode?(params[:passcode].to_s, passcode)

    redirect_to meeting_path(Meeting.create(api_secret), created: 1)
  end

  # GET /m/:id: the lobby and the call. An id this server did not make is a 404.
  def show; end

  # POST /m/:id/join { name }: anyone with the link enters a name. The server
  # makes the identity and keeps it, with the meeting, in an encrypted cookie:
  # the same person after a reload, and nobody can pick someone else's.
  def join
    name = Meeting.clean_name(params[:name])
    return render(json: { error: "enter your name" }, status: :bad_request) if name.empty?

    cookies.encrypted[COOKIE] = {
      value: { "meeting" => @meeting.id, "identity" => "u-#{SecureRandom.uuid}", "name" => name },
      expires: 12.hours, httponly: true, same_site: :lax
    }
    head :no_content
  end

  # purpleume:excerpt start
  # POST /m/:id/token: a token for the meeting's room, for the person who
  # entered their name for this meeting. The page calls it to join, and again
  # (getToken) when a reconnect needs a fresh token.
  def token
    attendee = cookies.encrypted[COOKIE]
    return render(json: { error: "enter your name first" }, status: :unauthorized) unless attendee.is_a?(Hash)
    # A cookie from another meeting does not open this one.
    unless attendee["meeting"] == @meeting.id
      return render(json: { error: "enter your name for this meeting" }, status: :forbidden)
    end

    token = PurpleumeToken.mint_token(
      api_secret,
      # Both from the server: the room from the signed meeting id, the
      # identity and the name from the encrypted cookie.
      room: @meeting.room,
      identity: attendee["identity"],
      name: attendee["name"],
      ttl: TOKEN_TTL,
      grants: GRANTS
    )
    render json: { token: token }
  end
  # purpleume:excerpt end

  private

  def api_secret = ENV.fetch("PURPLEUME_API_SECRET", "")

  def require_secret
    return if api_secret.start_with?("pum_sk_")

    message = "Set PURPLEUME_API_SECRET on the server (see .env.example)."
    logger.error(message)
    respond_to do |format|
      format.json { render json: { error: message }, status: :internal_server_error }
      format.any { render plain: message, status: :internal_server_error }
    end
  end

  def find_meeting
    @meeting = Meeting.find(api_secret, params[:id])
    return if @meeting

    respond_to do |format|
      format.json { render json: { error: "no such meeting" }, status: :not_found }
      format.any { render plain: "No such meeting.", status: :not_found }
    end
  end

  def render_new(note, status)
    @note = note
    render :new, status: status
  end

  # Hashing first makes both sides the same length.
  def same_passcode?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.digest(given), Digest::SHA256.digest(expected))
  end
end
