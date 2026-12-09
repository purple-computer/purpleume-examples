module Api
  # POST /api/recordings { room, files, error? }: the recorder reports that it
  # left the room and closed its files. Only the recorder has RECORDER_SECRET.
  class RecordingsController < BaseController
    def create
      return render(json: { error: "unauthorized" }, status: :unauthorized) unless Recorder.new.recorder?(request.authorization)

      report = Recorder.parse_report(request.request_parameters)
      return render(json: { error: "room and files" }, status: :bad_request) unless report

      interview = interviews.of_room(report[:room])
      return no_such_interview unless interview

      state = report[:error] && report[:files].empty? ? "failed" : "done"
      interviews.update(interview["id"]) { |i| i.merge("recording" => { "state" => state, "files" => report[:files], "error" => report[:error] }.compact) }
      render json: { ok: true }
    end
  end
end
