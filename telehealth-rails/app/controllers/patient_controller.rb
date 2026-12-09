# The patient's routes. The patient has no account: the link from the clinic
# starts a patient session in Rails' session cookie, and the server decides
# everything from it.
class PatientController < ApplicationController
  NOT_OPENED = "Open the link your clinic sent you.".freeze

  rate_limit to: 20, within: 10.minutes, only: :open,
             with: -> { render plain: "Too many tries. Wait a few minutes.", status: :too_many_requests }

  # GET /v/:key: the link the clinic sent. Starts the patient session and
  # redirects to /visit, so the key leaves the address bar. Opening the link
  # again ends the earlier session.
  def open
    value = visits.open_link(params[:key])
    return render "pages/gone", status: :not_found unless value

    session[:patient] = value
    redirect_to visit_page_path
  end

  # GET /api/visit: the patient's visit.
  def show
    visit = current_visit or return
    render json: { patientName: visit.patient_name, state: visit.state }
  end

  # POST /api/visit/wait: in the waiting room. The page asks every two
  # seconds while it waits; a page that stops asking leaves the waiting room.
  # The answer is the state: waiting, admitted or finished.
  def wait
    visit = current_visit or return
    render json: { state: visits.wait(visit).state }
  end

  # POST /api/visit/leave: out of the waiting room.
  def leave
    visit = visits.for_patient(session[:patient])
    visits.leave_waiting(visit) if visit
    head :no_content
  end

  # POST /api/visit/token: the patient's token, only once the clinician has
  # admitted them, and only until the visit ends. The page passes this route
  # as getToken, so a reconnect is checked again.
  def token
    visit = current_visit or return
    return render json: { error: "The clinician has not let you in yet." }, status: :forbidden unless visit.state == "admitted"

    render json: { token: VisitTokens.mint(visit, "patient") }
  end

  private

  def current_visit
    visit = visits.for_patient(session[:patient])
    render json: { error: NOT_OPENED }, status: :not_found unless visit
    visit
  end
end
