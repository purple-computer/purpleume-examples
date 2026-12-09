# The token, the stage (approved questions) and the upvotes.
class StageController < ApplicationController
  MAX_QUESTION = 300
  KEY = /\Aattendee-[\w-]{1,20}:[\w-]{1,40}\z/

  before_action :require_person

  # POST /api/token: a token for the webinar room, by role. The SDK calls it
  # again (getToken) when it reconnects.
  def token
    render json: { token: WebinarTokens.mint(person), role: person[:role], identity: person[:identity] }
  end

  # GET /api/stage: the questions on stage, for a page that joins late.
  def index
    render json: { questions: stage.questions }
  end

  # purpleume:excerpt start
  # POST /api/stage {"key", "text", "asker"}: a presenter approves a question.
  # It is saved first, then sent to everyone in the room on the topic "stage".
  def approve
    return render json: { error: "only presenters approve questions" }, status: :forbidden unless person[:role] == "presenter"

    key = params[:key]
    text = params[:text].to_s.strip[0, MAX_QUESTION]
    asker = params[:asker].to_s.strip[0, 40]
    # "<asker's identity>:<question id>", from the message's verified sender.
    unless key.is_a?(String) && key.match?(KEY) && !text.empty?
      return render json: { error: 'send {"key", "text", "asker"}' }, status: :unprocessable_content
    end

    question, created = stage.approve(key, text, asker, person[:identity])
    return render json: { error: "the stage is full" }, status: :conflict unless question

    send_to_room("stage", question) if created
    render json: { question:, sent: created }
  end
  # purpleume:excerpt end

  # POST /api/vote {"key"}: one upvote per identity for a question on stage;
  # the new count goes to everyone on the topic "votes".
  def vote
    key = params[:key].to_s
    votes = stage.vote(key, person[:identity])
    return render json: { error: "no such question on stage" }, status: :not_found if votes.nil?
    return render json: { error: "you voted for this question already" }, status: :conflict if votes == false

    send_to_room("votes", { key:, votes: })
    render json: { key:, votes: }
  end

  private

  # A message from the server: it arrives without `from`, which is how pages
  # tell it from a message an attendee could have sent.
  def send_to_room(topic, payload)
    Purpleume.api.send_message(Purpleume.room, payload.to_json, topic:)
  rescue PurpleumeApi::Error => e
    # not_found: the room is not open; pages that join later read GET /api/stage.
    raise unless e.code == "not_found"
  end

  def stage = @stage ||= Stage.new
end
