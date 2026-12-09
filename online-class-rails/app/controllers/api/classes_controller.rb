module Api
  class ClassesController < BaseController
    COOKIE = "online-class-session"
    # Seconds a token can be used to join; people already in the class stay connected.
    TOKEN_TTL = 600

    # 10 tries of the teacher's passcode per IP address in 10 minutes, so it cannot be guessed.
    rate_limit to: 10, within: 10.minutes, with: -> { too_many_requests }, only: :teacher, name: "passcode"

    # POST /api/teacher { passcode }: the passcode stands in for your sign-in.
    # The server makes the class code and the room name.
    def teacher
      given = params[:passcode]
      unless given.is_a?(String) && ActiveSupport::SecurityUtils.secure_compare(given, teacher_passcode)
        return render(json: { error: "wrong passcode" }, status: :unauthorized)
      end

      code = classes.create
      start_session({ role: "teacher", code: code, identity: ClassStore::TEACHER_IDENTITY })
      render json: { code: code }
    end

    # POST /api/join { code, name }: a student joins with the class code. The
    # server makes their identity and looks up the room.
    def join
      code = params[:code].is_a?(String) ? params[:code].strip.upcase : ""
      name = ClassStore.clean_name(params[:name])
      return render(json: { error: "enter your name" }, status: :bad_request) if name.empty?

      identity = ClassStore.code?(code) ? classes.add_student(code) : nil
      return render(json: { error: "no class with this code" }, status: :not_found) unless identity

      start_session({ role: "student", code: code, identity: identity, name: name })
      render json: { code: code }
    end

    # GET /api/me: who the visitor is in which class, so that a reload goes
    # back into the class. A student page also asks after it may have missed a message.
    def me
      s = session_data
      return render(json: { role: nil }) unless s
      return render(json: { role: nil, ended: true }) unless classes.get(s["code"])
      return render(json: { role: "teacher", code: s["code"] }) if s["role"] == "teacher"

      render json: { role: "student", code: s["code"], name: s["name"], allowed: classes.allowed?(s["code"], s["identity"]) }
    end

    # purpleume:excerpt start
    # POST /api/token: a token for the visitor's class. The room and the
    # identity come from the session; whether a student may publish comes from
    # the class, where only the teacher can change it. The page asks again to
    # join after Allow to speak, and the SDK asks (getToken) when it reconnects.
    def token
      s = session_data
      return render(json: { error: "not in a class" }, status: :not_found) unless s

      klass = classes.get(s["code"])
      return render(json: { error: "the class has ended" }, status: :gone) unless klass

      teacher = s["role"] == "teacher"
      allowed = teacher || classes.allowed?(s["code"], s["identity"])
      render json: { token: Purpleume::Token.mint(
        api_secret,
        room: klass["room"],
        identity: s["identity"],
        name: teacher ? "Teacher" : s["name"],
        metadata: { role: s["role"] }.to_json,
        ttl: TOKEN_TTL,
        # Written out: a token without grants allows everything. A student who
        # is not allowed to speak watches, listens and chats; publishing is refused.
        grants: if allowed
                  { publish: true, subscribe: true, sources: teacher ? %w[camera microphone screen] : %w[camera microphone], message: true }
                else
                  { publish: false, subscribe: true, sources: [], message: true }
                end,
        # Moderate this participant's video, whatever the project's default is.
        moderation: true
      ) }
    end
    # purpleume:excerpt end

    # POST /api/speak { identity, allowed }: the teacher lets a student speak,
    # or stops them. Grants are fixed for the connection a token opens, so the
    # server records the decision and tells the student's page, which joins
    # again with a new token.
    def speak
      s = teacher_session or return render(json: { error: "teachers only" }, status: :forbidden)
      identity = params[:identity]
      allowed = params[:allowed] == true
      unless identity.is_a?(String) && classes.student?(s["code"], identity)
        return render(json: { error: "no such student in this class" }, status: :not_found)
      end

      room = classes.get(s["code"])["room"]
      classes.set_allowed(s["code"], identity, allowed)
      # Stopping does not wait for the student's page: from now on the room
      # forwards nothing this identity publishes. Allowing again lifts that first.
      muted = ignore_absent { purpleume.mute_participant(room, identity, muted: !allowed, sources: %w[camera microphone]) }
      # Sent by the server, so it arrives without `from`: the student's page
      # trusts only such messages on this topic.
      delivered = ignore_absent { purpleume.send_message(room, topic: "speak", payload: { allowed: allowed }.to_json, to: [identity]) }
      render json: { allowed: allowed, delivered: delivered && muted }
    end

    # POST /api/end: the teacher ends the class. The code goes first, so that
    # nobody gets a new token, then the room is closed, which disconnects everyone.
    def finish
      s = teacher_session or return render(json: { error: "teachers only" }, status: :forbidden)
      klass = classes.get(s["code"])
      classes.finish(s["code"])
      ignore_absent { purpleume.close_room(klass["room"]) } if klass
      end_session
    end

    # POST /api/leave: a student leaves. To come back they join again with the code.
    def leave
      end_session
    end

    private

    def classes
      ClassStore.new(Rails.cache)
    end

    def session_data
      classes.session(cookies[COOKIE])
    end

    # The session of the teacher of a class, or nil for anyone else.
    def teacher_session
      s = session_data
      s if s && s["role"] == "teacher"
    end

    def start_session(data)
      cookies[COOKIE] = { value: classes.start_session(data), expires: ClassStore::CLASS_TTL,
                          httponly: true, same_site: :lax, secure: request.ssl? }
    end

    def end_session
      classes.end_session(cookies[COOKIE])
      cookies.delete(COOKIE, httponly: true, same_site: :lax)
      head :no_content
    end

    # Runs a REST call; false when the student (or the room) is not there right now.
    def ignore_absent
      yield
      true
    rescue Purpleume::Client::ApiError => e
      raise unless e.code == "not_found"

      false
    end
  end
end
