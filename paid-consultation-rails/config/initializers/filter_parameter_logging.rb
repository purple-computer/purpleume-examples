# Keep tokens and secrets out of the log.
Rails.application.config.filter_parameters += [:passw, :secret, :token, :passcode, :_key]
