module Api
  class TokensController < BaseController
    # Seconds a token can be used to join; the SDK asks for a new one when it reconnects.
    TTL = 600

    # purpleume:excerpt start
    # POST /api/interviews/:id/token { key? }: a token for the interview's room.
    # Signed in: an interviewer. With the key of the candidate's link: the
    # candidate. The page asks again on every reconnect (getToken).
    def create
      interview = interviews.get(params[:id])
      return no_such_interview unless interview
      return render(json: { error: "this interview has ended" }, status: :gone) if interview["finished_at"]

      candidate = interviewer.nil? && keys.candidate_key?(interview["id"], params[:key])
      unless interviewer || candidate
        return render(json: { error: "sign in, or open the link you were sent" }, status: :forbidden)
      end

      role = candidate ? "candidate" : "interviewer"
      identity = candidate ? "candidate-#{interview["id"]}" : interviewer["id"]
      token = Purpleume::Token.mint(
        api_secret,
        room: interview["room"], # from the record, never from the browser
        identity: identity,
        name: candidate ? interview["candidate_name"] : interviewer["name"],
        metadata: JSON.generate(role: role),
        ttl: TTL,
        # Written out: a token without grants allows everything. Interviewers
        # get panel chat (message: true). The candidate cannot send, and panel
        # lines go with `to` the interviewers, never to them.
        grants: { publish: true, subscribe: true, sources: %w[camera microphone], message: !candidate }
      )
      render json: { token: token, identity: identity, role: role }
    end
    # purpleume:excerpt end
  end
end
