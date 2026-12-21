CREATE TABLE users (
    id uuid PRIMARY KEY,
    login text COLLATE "C" NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (length(login) >= 10 AND login ~ '^[A-Za-z0-9@#_&%$*]+$')
);

-- Index fixed-size login digests so long valid logins are not limited by B-tree key size.
CREATE UNIQUE INDEX users_login_unique_idx ON users ((sha256(login::bytea)));

CREATE TABLE sessions (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);

CREATE TABLE images (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename text NOT NULL,
    file_path text NOT NULL UNIQUE,
    width integer NOT NULL CHECK (width >= 10),
    height integer NOT NULL CHECK (height >= 10),
    byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size < 20000000),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX images_user_id_idx ON images(user_id);

CREATE TABLE patterns (
    id uuid PRIMARY KEY,
    image_id uuid NOT NULL REFERENCES images(id) ON DELETE CASCADE,
    res_width integer NOT NULL CHECK (res_width BETWEEN 10 AND 2500),
    res_height integer NOT NULL CHECK (res_height BETWEEN 10 AND 2500),
    method_knitting text NOT NULL CHECK (method_knitting IN ('intarsia', 'filet')),
    file_path text NOT NULL UNIQUE,
    preview_path text NOT NULL UNIQUE,
    filename text NOT NULL,
    legend text[] NOT NULL CHECK (cardinality(legend) > 0),
    legend_height integer NOT NULL,
    byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size < 35000000),
    algorithm_version text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((method_knitting = 'filet' AND legend_height = 40) OR
           (method_knitting = 'intarsia' AND legend_height BETWEEN 40 AND 600))
);
CREATE INDEX patterns_image_id_idx ON patterns(image_id);
CREATE INDEX patterns_created_at_idx ON patterns(created_at DESC);
