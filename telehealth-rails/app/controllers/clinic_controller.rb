# The clinic's routes under /api/clinic. The clinician signs in with a
# passcode (a stand-in for your sign-in) kept in Rails' session cookie; the
# page sends the CSRF token in a header.
class ClinicController < ApplicationController
  before_action :require_clinician, except: %i[session_state sign_in sign_out]

  rate_limit to: 10, within: 10.minutes, only: :sign_in,
             with: -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests }

  # GET /api/clinic/session: whether this browser is signed in.
  def session_state
    Purpleume.clinician_passcode # says what to do when CLINICIAN_PASSCODE is missing
    render json: { signedIn: clinician? }
  end

  # POST /api/clinic/session {"passcode"}
  def sign_in
    unless same?(params[:passcode].to_s, Purpleume.clinician_passcode)
      return render json: { error: "wrong passcode" }, status: :unauthorized
    end

    reset_session
    session[:clinician] = true
    # reset_session drops the old CSRF token: the page takes the new one.
    render json: { signedIn: true, csrfToken: form_authenticity_token }
  end

  # DELETE /api/clinic/session
  def sign_out
    reset_session
    render json: { signedIn: false, csrfToken: form_authenticity_token }
  end

  # GET /api/clinic/visits: the lobby, asked every two seconds.
  def index
    render json: { visits: visits.all.map(&:for_clinic) }
  end

  # POST /api/clinic/visits {"patientName"}: a new visit, and the link for the patient.
  def create
    name = params[:patientName].is_a?(String) ? params[:patientName].gsub(/[\x00-\x1f\x7f]/, " ").strip : ""
    return render json: { error: "patientName: 1 to 60 characters" }, status: :unprocessable_content unless name.length.between?(1, 60)

    visit, key = visits.create(name)
    render json: { id: visit.id, link: patient_link_url(key) }, status: :created
  end

  # POST /api/clinic/visits/:id/admit: lets the waiting patient in. Their
  # page, which asks every two seconds, sees "admitted" and only then gets a
  # token. The clinician's own token comes in the answer.
  def admit
    visit = visits.admit(params[:id])
    if visit.is_a?(String)
      return render json: { error: visit }, status: visit == "no such visit" ? :not_found : :conflict
    end

    render json: { token: VisitTokens.mint(visit, "clinician") }
  end

  # POST /api/clinic/visits/:id/token: the clinician's token again (rejoining, reconnecting).
  def token
    visit = visits.find(params[:id])
    return render json: { error: "no such visit" }, status: :not_found unless visit
    return render json: { error: "This visit is not in progress." }, status: :conflict unless visit.state == "admitted"

    render json: { token: VisitTokens.mint(visit, "clinician") }
  end

  # POST /api/clinic/visits/:id/end: the visit is over. The room is closed,
  # which disconnects both sides, and the patient's link stops working.
  def finish
    visit = visits.finish(params[:id])
    return render json: { error: "no such visit" }, status: :not_found unless visit

    begin
      Purpleume.api.close_room(visit.room)
    rescue PurpleumeApi::Error => e
      # not_found: nobody is in the room any more.
      raise unless e.code == "not_found"
    end
    logger.info("visit finished visit=#{visit.id} room=#{visit.room}")
    render json: { state: "finished" }
  end

  private

  def clinician? = session[:clinician] == true

  def require_clinician
    render json: { error: "sign in first" }, status: :unauthorized unless clinician?
  end

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(given), Digest::SHA256.hexdigest(expected))
  end
end
