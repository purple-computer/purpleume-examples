# The reader: the mock sign-in, "Available", and the list of readings.
# Replace the sign-in with your real one (see the README).
class Api::ReaderController < ApplicationController
  include ClientIdentity
  include ReaderSession
  include RateLimits
  limit "sign-in", 10, 10.minutes, only: :sign_in
  limit "status", 120, 1.minute, only: %i[availability readings]

  # The reader counts as available for this long after the last heartbeat.
  HEARTBEAT_MS = 30_000

  before_action :require_reader, only: %i[availability readings]

  # GET /api/reader/session: whether the reader is signed in.
  def show = render(json: { signedIn: reader? })

  # POST /api/reader/session {"passcode": "..."}: signs in.
  def sign_in
    return render(json: { error: "wrong passcode" }, status: :unauthorized) unless same_passcode?(params[:passcode])

    sign_in_reader
    # A new session has a new CSRF token: the page uses it from now on.
    render json: { signedIn: true, csrfToken: form_authenticity_token }
  end

  # DELETE /api/reader/session: signs out.
  def sign_out
    reset_session
    render json: { signedIn: false, csrfToken: form_authenticity_token }
  end

  # POST /api/reader/availability {"available": true|false}: the reader's page
  # sends this every 10 seconds while the reader waits for clients. Clients
  # can start a reading only while the reader is available.
  def availability
    on = params[:available] == true
    Readings.store.reader_heartbeat(on ? now_ms + HEARTBEAT_MS : 0)
    render json: { available: on }
  end

  # GET /api/reader/readings: the newest readings that were paid for.
  def readings
    list = Readings.store.recent(30).reject { |r| %w[pending expired].include?(r[:status]) }
    render json: { readings: list.map { |r| ReadingView.list_item(r) } }
  end

  private

  def require_reader
    render json: { error: "not signed in" }, status: :unauthorized unless reader?
  end
end
