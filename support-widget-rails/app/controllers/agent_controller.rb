# The agents' console, at /api/agent. Requests come from this server's own
# page with the CSRF token in a header; the agent is in Rails' session cookie
# (SameSite=Strict, so another site's page never sends it).
class AgentController < ApplicationController
  before_action :require_agent, except: %i[session_state sign_in sign_out]

  rate_limit to: 10, within: 10.minutes, only: :sign_in,
             with: -> { render json: { error: "too many requests, slow down" }, status: :too_many_requests }

  # GET /api/agent/session
  def session_state
    Purpleume.agent_passcode # says what to do when AGENT_PASSCODE is missing
    render json: agent ? { signedIn: true, name: agent["name"] } : { signedIn: false }
  end

  # POST /api/agent/session {"passcode", "name"}: a stand-in for your sign-in.
  def sign_in
    unless same?(params[:passcode].to_s, Purpleume.agent_passcode)
      return render json: { error: "wrong passcode" }, status: :unauthorized
    end

    name = clean(params[:name], 40).presence || "Support"
    reset_session
    session[:agent] = { "identity" => "agent-#{SecureRandom.hex(12)}", "name" => name }
    # reset_session drops the old CSRF token: the page takes the new one.
    render json: { signedIn: true, name:, csrfToken: form_authenticity_token }
  end

  # DELETE /api/agent/session
  def sign_out
    reset_session
    render json: { signedIn: false, csrfToken: form_authenticity_token }
  end

  # GET /api/agent/queue: who is waiting, asked every two seconds.
  def queue
    now = Tickets.now_ms
    render json: { waiting: tickets.waiting.map { |t|
      { id: t["id"], name: t["name"], page: t["page"], site: t["origin"], waitedSeconds: [(now - t["created_at"]) / 1000, 0].max }
    } }
  end

  # POST /api/agent/accept {"id"}: answers a visitor. Two agents cannot answer the same one.
  def accept
    t = tickets.accept(params[:id].to_s, agent: agent["identity"], agent_name: agent["name"])
    return render(json: { error: "someone else answered, or the visitor left" }, status: :conflict) unless t

    render json: {
      token: CallTokens.mint(t, identity: agent["identity"], name: agent["name"], agent: true),
      visitor: { name: t["name"], page: t["page"], site: t["origin"] }
    }
  end

  # POST /api/agent/token {"id"}: a new token for the agent's own call (reconnecting).
  def token
    t = tickets.get(params[:id].to_s)
    return render(json: { error: "no such call" }, status: :not_found) unless t && t["state"] == "accepted" && t["agent"] == agent["identity"]

    render json: { token: CallTokens.mint(t, identity: agent["identity"], name: agent["name"], agent: true) }
  end

  # POST /api/agent/end {"id"}: hangs up the agent's own call.
  def finish
    t = tickets.get(params[:id].to_s)
    return render(json: { error: "no such call" }, status: :not_found) unless t && t["agent"] == agent["identity"]

    end_call(t["id"])
    render json: { status: "ended" }
  end

  private

  def agent
    a = session[:agent]
    a.is_a?(Hash) && a["identity"].is_a?(String) ? a : nil
  end

  def require_agent
    render json: { error: "sign in first" }, status: :unauthorized unless agent
  end

  # Compares digests, so the time taken says nothing about the passcode.
  def same?(given, expected)
    ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(given), Digest::SHA256.hexdigest(expected))
  end
end
