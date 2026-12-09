module Api
  # The interviewers' routes (signed in), and the candidate's consent.
  class InterviewsController < BaseController
    # The recorder's identity: its tile is hidden, and nobody can remove it from the page.
    RECORDER_IDENTITY = "recorder"

    before_action :require_interviewer, except: :consent

    # GET /api/interviews
    def index
      render json: interviews.list.map { |i|
        { id: i["id"], candidateName: i["candidate_name"], position: i["position"], consentAt: i["consent_at"], finishedAt: i["finished_at"] }
      }
    end

    # POST /api/interviews { candidateName, position }: the answer carries the
    # candidate's link. The key in it is an HMAC, not stored anywhere, and it
    # comes after #, so the browser never sends it with the page request.
    def create
      candidate_name = InterviewStore.clean_text(params[:candidateName], 80)
      position = InterviewStore.clean_text(params[:position], 80)
      return render(json: { error: "candidate name and position: 1 to 80 characters" }, status: :bad_request) unless candidate_name && position

      interview = interviews.create(candidate_name, position)
      render json: { id: interview["id"], candidateLink: "/i/#{interview["id"]}#k=#{keys.candidate_key(interview["id"])}" }
    end

    # GET /api/interviews/:id: what the interviewer page shows and polls.
    def show
      i = interviews.get(params[:id])
      return no_such_interview unless i

      render json: {
        me: interviewer, candidateName: i["candidate_name"], position: i["position"], consentAt: i["consent_at"],
        recording: i["recording"], finishedAt: i["finished_at"], criteria: InterviewStore::CRITERIA,
        card: page_card(i["scorecards"][interviewer["id"]]), recorderReady: Recorder.new.ready?
      }
    end

    # GET /api/interviews/:id/summary: every interviewer's scores and notes.
    def summary
      i = interviews.get(params[:id])
      return no_such_interview unless i

      render json: {
        candidateName: i["candidate_name"], position: i["position"], room: i["room"], consentAt: i["consent_at"],
        finishedAt: i["finished_at"], recording: i["recording"], criteria: InterviewStore::CRITERIA,
        totals: InterviewStore.summary(i), cards: i["scorecards"].values.map { |c| page_card(c) }
      }
    end

    # POST /api/interviews/:id/consent { key, consent: true }: the candidate
    # agrees to be recorded. Stored with the time; recording starts only after.
    def consent
      return no_such_interview unless interviews.get(params[:id]) && keys.candidate_key?(params[:id], params[:key])
      return render(json: { error: "consent: true" }, status: :bad_request) unless params[:consent] == true

      interviews.update(params[:id]) { |i| i.merge("consent_at" => i["consent_at"] || InterviewStore.now) }
      render json: { ok: true }
    end

    # PUT /api/interviews/:id/scorecard { scores, notes }: the signed-in
    # interviewer's own scorecard. The candidate has no route that reads it.
    def scorecard
      body = request.request_parameters
      card = InterviewStore.clean_scorecard(body.slice("scores", "notes"), interviewer["name"])
      return render(json: { error: "scores: 1 to 5 for known criteria; notes: up to 5,000 characters" }, status: :bad_request) unless card

      saved = interviews.update(params[:id]) { |i| i.merge("scorecards" => i["scorecards"].merge(interviewer["id"] => card)) }
      return no_such_interview unless saved

      render json: { savedAt: card["updated_at"] }
    end

    # POST /api/interviews/:id/record: asks the Go recorder to join the room.
    # Refused until the candidate's consent is stored.
    def record
      recorder = Recorder.new
      unless recorder.ready?
        return render(json: { error: "Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README)." }, status: :internal_server_error)
      end
      i = interviews.get(params[:id])
      return no_such_interview unless i
      return render(json: { error: "the candidate has not agreed to be recorded" }, status: :conflict) unless i["consent_at"]
      return render(json: { state: i["recording"]["state"] }) if %w[starting recording].include?(i["recording"]["state"])

      interviews.update(i["id"]) { |x| x.merge("recording" => { "state" => "starting", "files" => [] }) }
      begin
        recorder.start(i["room"])
      rescue Recorder::Error => e
        interviews.update(i["id"]) { |x| x.merge("recording" => { "state" => "failed", "files" => [], "error" => e.message }) }
        return render(json: { error: "the recorder did not start: #{e.message}" }, status: :bad_gateway)
      end
      render json: { state: "starting" }
    end

    # POST /api/interviews/:id/remove { identity }: disconnects someone who
    # joined the wrong interview. Without a ban: the candidate may come back.
    def remove
      i = interviews.get(params[:id])
      return no_such_interview unless i

      identity = params[:identity]
      if !identity.is_a?(String) || !identity.match?(/\A[\w.:@-]{1,128}\z/) || identity == interviewer["id"] || identity == RECORDER_IDENTITY
        return render(json: { error: "identity: someone else in the room" }, status: :bad_request)
      end
      begin
        Purpleume::Client.new(api_secret).remove_participant(i["room"], identity)
      rescue Purpleume::Client::ApiError => e
        return render(json: { error: "not in the room" }, status: :not_found) if e.code == "not_found"

        raise
      end
      render json: { removed: identity }
    end

    private

    # A scorecard with the names the page uses.
    def page_card(card)
      card && { name: card["name"], scores: card["scores"], notes: card["notes"], updatedAt: card["updated_at"] }
    end
  end
end
