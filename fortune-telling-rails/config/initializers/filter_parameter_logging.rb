# Kept out of the log: passcodes, tokens and secrets.
Rails.application.config.filter_parameters += [
  :passw, :passcode, :secret, :token, :_key, :crypt, :salt, :certificate, :otp
]
