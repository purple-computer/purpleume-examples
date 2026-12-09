# The calls: start, ring, answer and end. The page asks GET /api/call once a
# second, which is also how a call rings on the other side and how the server
# knows that both people are still there.
class CallsController < ApplicationController
  include SignedIn

  limit_per_user to: 150, within: 1.minute, only: :show
  limit_per_user to: 20, within: 1.minute, except: :show

  # GET /api/call: the signed-in user's latest call.
  def show
    answer Purpleume.calls.poll(current_user)
  end

  # POST /api/call {"to": "sam"}: calls someone the user is matched with.
  # The server makes a new room for the call; the browser never picks one.
  def create
    to = params[:to]
    # Your matching decides who may call whom.
    unless to.is_a?(String) && Members.matched?(current_user, to)
      return render json: { error: "you can only call your matches" }, status: :forbidden
    end

    call = Purpleume.calls.start(current_user, to)
    return render json: { error: call.to_s }, status: :conflict if call.is_a?(Symbol)

    answer call
  end

  # POST /api/call/accept {"id": "..."}: the person called answers. Only they
  # can, and only while it rings.
  def accept
    id = self.class.call_id(params[:id])
    return render json: { error: "no such call" }, status: :not_found unless id

    call = Purpleume.calls.accept(id, current_user)
    return render json: { error: "the call is no longer ringing" }, status: :conflict unless call

    answer call
  end

  # POST /api/call/end {"id": "..."}: cancel (the caller, while it rings),
  # decline (the person called, while it rings) or hang up.
  def finish
    id = self.class.call_id(params[:id])
    call = id && Purpleume.calls.get(id)
    return render json: { error: "no such call" }, status: :not_found unless call&.has?(current_user)

    unless call.ended?
      reason = if call.state == Call::ACTIVE then "hung_up"
               elsif call.caller == current_user then "canceled"
               else "declined"
               end
      call = Purpleume.calls.finish(call.id, reason, current_user)
    end
    answer call
  end

  # A call's id from the request: letters, digits and hyphens.
  def self.call_id(value)
    value.is_a?(String) && value.match?(/\A[a-z0-9][a-z0-9-]{0,99}\z/) ? value : nil
  end

  private

  def answer(call)
    response.headers["Cache-Control"] = "no-store"
    render json: { call: call&.view_for(current_user) }
  end
end
