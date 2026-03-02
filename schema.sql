--
-- PostgreSQL database dump
--

-- Dumped from database version 14.15 (Homebrew)
-- Dumped by pg_dump version 14.17 (Homebrew)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: ratings_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ratings_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
      BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
      $$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: blocked_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blocked_users (
    user_id integer NOT NULL,
    blocked_user_id integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id integer NOT NULL,
    user_id integer,
    video_id integer NOT NULL,
    comment text NOT NULL,
    "timestamp" timestamp without time zone DEFAULT now(),
    created_at timestamp without time zone DEFAULT now(),
    video_url text
);


--
-- Name: comments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.comments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: comments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.comments_id_seq OWNED BY public.comments.id;


--
-- Name: favorite_spots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.favorite_spots (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    spot_id text,
    name text NOT NULL,
    lat double precision,
    lng double precision,
    region text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: favorite_spots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.favorite_spots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: favorite_spots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.favorite_spots_id_seq OWNED BY public.favorite_spots.id;


--
-- Name: follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.follows (
    id integer NOT NULL,
    follower_id integer,
    followee_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: follows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.follows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: follows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.follows_id_seq OWNED BY public.follows.id;


--
-- Name: likes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.likes (
    id integer NOT NULL,
    user_id integer NOT NULL,
    video_id integer NOT NULL
);


--
-- Name: likes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.likes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: likes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.likes_id_seq OWNED BY public.likes.id;


--
-- Name: market_listings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_listings (
    id integer NOT NULL,
    owner_user_id integer,
    title text NOT NULL,
    price numeric(12,2),
    description text,
    contact text,
    location text,
    images text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    seller_user_id integer
);


--
-- Name: market_listings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.market_listings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: market_listings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.market_listings_id_seq OWNED BY public.market_listings.id;


--
-- Name: market_ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_ratings (
    id bigint NOT NULL,
    listing_id integer NOT NULL,
    user_id integer,
    rating integer NOT NULL,
    comment text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT market_ratings_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


--
-- Name: market_ratings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.market_ratings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: market_ratings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.market_ratings_id_seq OWNED BY public.market_ratings.id;


--
-- Name: market_saved; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_saved (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    listing_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: market_saved_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.market_saved_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: market_saved_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.market_saved_id_seq OWNED BY public.market_saved.id;


--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id integer NOT NULL,
    user_id integer,
    spot_name text,
    media_url text NOT NULL,
    media_type text NOT NULL,
    upload_time timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    metadata jsonb DEFAULT '{}'::jsonb,
    caption text,
    location_tag text
);


--
-- Name: media_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.media_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: media_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.media_id_seq OWNED BY public.media.id;


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id integer NOT NULL,
    sender_id integer,
    receiver_id integer,
    message_text text NOT NULL,
    "timestamp" timestamp without time zone DEFAULT now(),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    listing_id integer,
    shop_id integer,
    media_url text
);


--
-- Name: messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.messages_id_seq OWNED BY public.messages.id;


--
-- Name: ratings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ratings (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    target_type text NOT NULL,
    target_id bigint NOT NULL,
    rating integer NOT NULL,
    comment text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ratings_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT ratings_target_type_check CHECK ((target_type = ANY (ARRAY['shop'::text, 'listing'::text])))
);


--
-- Name: ratings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ratings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ratings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ratings_id_seq OWNED BY public.ratings.id;


--
-- Name: shop_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shop_claims (
    id integer NOT NULL,
    shop_id integer NOT NULL,
    requester_user_id integer NOT NULL,
    message text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    decided_at timestamp with time zone,
    decided_by_user_id integer,
    admin_note text
);


--
-- Name: shop_claims_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.shop_claims_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: shop_claims_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.shop_claims_id_seq OWNED BY public.shop_claims.id;


--
-- Name: shop_clicks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shop_clicks (
    id bigint NOT NULL,
    shop_id integer,
    user_id integer,
    spot_id integer,
    source text,
    ts timestamp without time zone DEFAULT now(),
    ua text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: shop_clicks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.shop_clicks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: shop_clicks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.shop_clicks_id_seq OWNED BY public.shop_clicks.id;


--
-- Name: shops; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shops (
    id integer NOT NULL,
    name text NOT NULL,
    website_url text,
    phone text,
    logo_url text,
    description text,
    address text,
    lat numeric(9,6),
    lng numeric(9,6),
    owner_user_id integer,
    status text DEFAULT 'pending'::text NOT NULL,
    tier text DEFAULT 'free'::text NOT NULL,
    promo_text text,
    coupon_code text,
    created_at timestamp without time zone DEFAULT now(),
    is_featured boolean DEFAULT false NOT NULL,
    email text,
    nearest_spot text,
    categories text[],
    logo_path text,
    sponsored_until timestamp with time zone
);


--
-- Name: shops_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.shops_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: shops_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.shops_id_seq OWNED BY public.shops.id;


--
-- Name: spot_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.spot_alerts (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    spot text NOT NULL,
    min_height_ft numeric,
    max_height_ft numeric,
    wind text,
    time_range text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: spot_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.spot_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: spot_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.spot_alerts_id_seq OWNED BY public.spot_alerts.id;


--
-- Name: surfers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.surfers (
    id integer NOT NULL,
    user_id integer,
    latitude numeric(9,6),
    longitude numeric(9,6),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: surfers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.surfers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: surfers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.surfers_id_seq OWNED BY public.surfers.id;


--
-- Name: user_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_favorites (
    id integer NOT NULL,
    user_id integer NOT NULL,
    spot_name text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    lat double precision,
    lng double precision,
    region text
);


--
-- Name: user_favorites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_favorites_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_favorites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_favorites_id_seq OWNED BY public.user_favorites.id;


--
-- Name: user_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_settings (
    user_id integer NOT NULL,
    privacy_is_private boolean DEFAULT false NOT NULL,
    privacy_show_activity boolean DEFAULT true NOT NULL,
    privacy_allow_message_requests text DEFAULT 'everyone'::text NOT NULL,
    notif_email_messages boolean DEFAULT true NOT NULL,
    notif_email_follows boolean DEFAULT true NOT NULL,
    notif_push_messages boolean DEFAULT true NOT NULL,
    notif_push_mentions boolean DEFAULT true NOT NULL,
    security_two_factor_enabled boolean DEFAULT false NOT NULL,
    payments_plan text DEFAULT 'Free'::text NOT NULL,
    payments_status text DEFAULT 'inactive'::text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    username character varying(255),
    email character varying(255) NOT NULL,
    password text NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    latitude double precision,
    longitude double precision,
    profile_pic text,
    bio text,
    location text,
    home_spot text,
    home_surf_spot text,
    first_name character varying,
    last_name character varying,
    dob date,
    reset_token text,
    reset_token_expiry timestamp without time zone,
    updated_at timestamp without time zone DEFAULT now(),
    is_verified boolean DEFAULT false NOT NULL,
    verify_token_hash text,
    verify_token_expires timestamp with time zone,
    verify_token_expiry timestamp with time zone,
    pending_email text,
    email_change_token text,
    email_change_expires timestamp without time zone,
    auth_revoked_after timestamp without time zone,
    password_hash text,
    is_private boolean DEFAULT false NOT NULL,
    show_activity boolean DEFAULT true NOT NULL,
    message_requests text DEFAULT 'everyone'::text NOT NULL,
    blocked_users integer[] DEFAULT '{}'::integer[] NOT NULL,
    two_factor_enabled boolean DEFAULT false NOT NULL,
    login_alerts boolean DEFAULT true NOT NULL,
    require_verification_for_email_change boolean DEFAULT true NOT NULL,
    who_can_comment text DEFAULT 'everyone'::text NOT NULL,
    blur_sensitive boolean DEFAULT false NOT NULL,
    notif_quiet_start text,
    notif_quiet_end text,
    notif_digest text DEFAULT 'off'::text NOT NULL,
    pref_units_length text DEFAULT 'ft'::text NOT NULL,
    pref_units_temp text DEFAULT 'F'::text NOT NULL,
    pref_units_wind text DEFAULT 'mph'::text NOT NULL,
    pref_time_format text DEFAULT '12h'::text NOT NULL,
    pref_language text DEFAULT 'en'::text NOT NULL,
    pref_theme text DEFAULT 'auto'::text NOT NULL,
    pref_reduced_motion boolean DEFAULT false NOT NULL,
    content_default_visibility text DEFAULT 'public'::text NOT NULL,
    content_autoplay text DEFAULT 'wifi'::text NOT NULL,
    content_data_saver boolean DEFAULT false NOT NULL,
    auto_geotag boolean DEFAULT false NOT NULL,
    watermark_enabled boolean DEFAULT false NOT NULL,
    watermark_position text DEFAULT 'bottom-right'::text NOT NULL,
    nearby_visible boolean DEFAULT true NOT NULL,
    location_share_precision text DEFAULT 'approximate'::text NOT NULL,
    location_default_radius_km integer DEFAULT 25 NOT NULL,
    map_style text DEFAULT 'satellite'::text NOT NULL,
    map_overlays text[] DEFAULT '{}'::text[] NOT NULL
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: videos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.videos (
    id integer NOT NULL,
    spot_name character varying(255) NOT NULL,
    video_url text,
    upload_time timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    wave_height numeric(5,2),
    weather character varying(255),
    wind_direction character varying(50),
    crowd_level character varying(50),
    metadata jsonb,
    user_id integer,
    object_detections jsonb,
    scenes jsonb,
    faces jsonb,
    highlights jsonb,
    caption text,
    tags text[],
    filter_name text,
    music_uri text,
    image_url text,
    CONSTRAINT videos_video_or_image_chk CHECK (((COALESCE(video_url, ''::text) <> ''::text) OR (COALESCE(image_url, ''::text) <> ''::text)))
);


--
-- Name: videos_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.videos_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: videos_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.videos_id_seq OWNED BY public.videos.id;


--
-- Name: comments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments ALTER COLUMN id SET DEFAULT nextval('public.comments_id_seq'::regclass);


--
-- Name: favorite_spots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_spots ALTER COLUMN id SET DEFAULT nextval('public.favorite_spots_id_seq'::regclass);


--
-- Name: follows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows ALTER COLUMN id SET DEFAULT nextval('public.follows_id_seq'::regclass);


--
-- Name: likes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes ALTER COLUMN id SET DEFAULT nextval('public.likes_id_seq'::regclass);


--
-- Name: market_listings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_listings ALTER COLUMN id SET DEFAULT nextval('public.market_listings_id_seq'::regclass);


--
-- Name: market_ratings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_ratings ALTER COLUMN id SET DEFAULT nextval('public.market_ratings_id_seq'::regclass);


--
-- Name: market_saved id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_saved ALTER COLUMN id SET DEFAULT nextval('public.market_saved_id_seq'::regclass);


--
-- Name: media id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media ALTER COLUMN id SET DEFAULT nextval('public.media_id_seq'::regclass);


--
-- Name: messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages ALTER COLUMN id SET DEFAULT nextval('public.messages_id_seq'::regclass);


--
-- Name: ratings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ratings ALTER COLUMN id SET DEFAULT nextval('public.ratings_id_seq'::regclass);


--
-- Name: shop_claims id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_claims ALTER COLUMN id SET DEFAULT nextval('public.shop_claims_id_seq'::regclass);


--
-- Name: shop_clicks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_clicks ALTER COLUMN id SET DEFAULT nextval('public.shop_clicks_id_seq'::regclass);


--
-- Name: shops id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shops ALTER COLUMN id SET DEFAULT nextval('public.shops_id_seq'::regclass);


--
-- Name: spot_alerts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.spot_alerts ALTER COLUMN id SET DEFAULT nextval('public.spot_alerts_id_seq'::regclass);


--
-- Name: surfers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.surfers ALTER COLUMN id SET DEFAULT nextval('public.surfers_id_seq'::regclass);


--
-- Name: user_favorites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites ALTER COLUMN id SET DEFAULT nextval('public.user_favorites_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: videos id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos ALTER COLUMN id SET DEFAULT nextval('public.videos_id_seq'::regclass);


--
-- Name: blocked_users blocked_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_pkey PRIMARY KEY (user_id, blocked_user_id);


--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);


--
-- Name: favorite_spots favorite_spots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_spots
    ADD CONSTRAINT favorite_spots_pkey PRIMARY KEY (id);


--
-- Name: follows follows_follower_id_followed_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_follower_id_followed_id_key UNIQUE (follower_id, followee_id);


--
-- Name: follows follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (id);


--
-- Name: likes likes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_pkey PRIMARY KEY (id);


--
-- Name: likes likes_user_id_video_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_user_id_video_id_key UNIQUE (user_id, video_id);


--
-- Name: market_listings market_listings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_pkey PRIMARY KEY (id);


--
-- Name: market_ratings market_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_ratings
    ADD CONSTRAINT market_ratings_pkey PRIMARY KEY (id);


--
-- Name: market_saved market_saved_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_saved
    ADD CONSTRAINT market_saved_pkey PRIMARY KEY (id);


--
-- Name: market_saved market_saved_user_id_listing_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_saved
    ADD CONSTRAINT market_saved_user_id_listing_id_key UNIQUE (user_id, listing_id);


--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: ratings ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ratings
    ADD CONSTRAINT ratings_pkey PRIMARY KEY (id);


--
-- Name: ratings ratings_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ratings
    ADD CONSTRAINT ratings_unique UNIQUE (user_id, target_type, target_id);


--
-- Name: shop_claims shop_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_claims
    ADD CONSTRAINT shop_claims_pkey PRIMARY KEY (id);


--
-- Name: shop_clicks shop_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_clicks
    ADD CONSTRAINT shop_clicks_pkey PRIMARY KEY (id);


--
-- Name: shops shops_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shops
    ADD CONSTRAINT shops_pkey PRIMARY KEY (id);


--
-- Name: spot_alerts spot_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.spot_alerts
    ADD CONSTRAINT spot_alerts_pkey PRIMARY KEY (id);


--
-- Name: surfers surfers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.surfers
    ADD CONSTRAINT surfers_pkey PRIMARY KEY (id);


--
-- Name: surfers surfers_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.surfers
    ADD CONSTRAINT surfers_user_id_key UNIQUE (user_id);


--
-- Name: users unique_email; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT unique_email UNIQUE (email);


--
-- Name: users unique_username; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT unique_username UNIQUE (username);


--
-- Name: user_favorites user_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_pkey PRIMARY KEY (id);


--
-- Name: user_settings user_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: videos videos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_pkey PRIMARY KEY (id);


--
-- Name: comments_video_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_video_id_idx ON public.comments USING btree (video_id);


--
-- Name: idx_comments_video_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comments_video_id ON public.comments USING btree (video_id);


--
-- Name: idx_follows_followee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_follows_followee ON public.follows USING btree (followee_id);


--
-- Name: idx_follows_follower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_follows_follower ON public.follows USING btree (follower_id);


--
-- Name: idx_likes_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_likes_user_id ON public.likes USING btree (user_id);


--
-- Name: idx_likes_video_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_likes_video_id ON public.likes USING btree (video_id);


--
-- Name: idx_market_listings_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_listings_created_at ON public.market_listings USING btree (created_at DESC);


--
-- Name: idx_messages_inbox; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_inbox ON public.messages USING btree (receiver_id, created_at DESC);


--
-- Name: idx_messages_listing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_listing ON public.messages USING btree (listing_id);


--
-- Name: idx_messages_pair; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_pair ON public.messages USING btree (sender_id, receiver_id, created_at);


--
-- Name: idx_messages_pair_listing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_pair_listing ON public.messages USING btree (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id), listing_id, created_at);


--
-- Name: idx_messages_pair_rev; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_pair_rev ON public.messages USING btree (receiver_id, sender_id, created_at);


--
-- Name: idx_messages_pair_shop; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_pair_shop ON public.messages USING btree (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id), shop_id, created_at);


--
-- Name: idx_messages_shop; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messages_shop ON public.messages USING btree (shop_id);


--
-- Name: idx_pair_receiver_id_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pair_receiver_id_created_at ON public.messages USING btree (LEAST(sender_id, receiver_id), GREATEST(sender_id, receiver_id), created_at);


--
-- Name: idx_ratings_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ratings_target ON public.ratings USING btree (target_type, target_id);


--
-- Name: idx_ratings_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ratings_user ON public.ratings USING btree (user_id);


--
-- Name: idx_users_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_id ON public.users USING btree (id);


--
-- Name: idx_videos_spot_norm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_videos_spot_norm ON public.videos USING btree (lower(TRIM(BOTH FROM spot_name)));


--
-- Name: idx_videos_upload_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_videos_upload_time ON public.videos USING btree (upload_time DESC);


--
-- Name: idx_videos_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_videos_user_id ON public.videos USING btree (user_id);


--
-- Name: idx_videos_user_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_videos_user_time ON public.videos USING btree (user_id, upload_time DESC);


--
-- Name: market_listings_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_listings_owner_idx ON public.market_listings USING btree (owner_user_id);


--
-- Name: market_ratings_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_ratings_listing_idx ON public.market_ratings USING btree (listing_id);


--
-- Name: market_saved_listing_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_saved_listing_idx ON public.market_saved USING btree (listing_id);


--
-- Name: market_saved_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX market_saved_user_idx ON public.market_saved USING btree (user_id);


--
-- Name: ratings_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ratings_target_idx ON public.ratings USING btree (target_type, target_id);


--
-- Name: ratings_unique_user_target; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ratings_unique_user_target ON public.ratings USING btree (user_id, target_type, target_id);


--
-- Name: shop_claims_one_pending_per_user_per_shop; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX shop_claims_one_pending_per_user_per_shop ON public.shop_claims USING btree (shop_id, requester_user_id) WHERE (status = 'pending'::text);


--
-- Name: shop_claims_shop_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shop_claims_shop_idx ON public.shop_claims USING btree (shop_id);


--
-- Name: shop_claims_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shop_claims_status_idx ON public.shop_claims USING btree (status);


--
-- Name: shop_clicks_shop_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shop_clicks_shop_time_idx ON public.shop_clicks USING btree (shop_id, created_at DESC);


--
-- Name: shops_featured_status_ix; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shops_featured_status_ix ON public.shops USING btree (is_featured, status);


--
-- Name: shops_lat_lng_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shops_lat_lng_idx ON public.shops USING btree (lat, lng);


--
-- Name: shops_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shops_status_idx ON public.shops USING btree (status);


--
-- Name: spot_alerts_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX spot_alerts_user_idx ON public.spot_alerts USING btree (user_id);


--
-- Name: uf_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX uf_user_idx ON public.user_favorites USING btree (user_id);


--
-- Name: uniq_user_fav; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_user_fav ON public.favorite_spots USING btree (user_id, spot_id) WHERE (spot_id IS NOT NULL);


--
-- Name: user_fav_by_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_fav_by_user ON public.user_favorites USING btree (user_id, spot_name, lat, lng);


--
-- Name: user_fav_unique_with_coords; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_fav_unique_with_coords ON public.user_favorites USING btree (user_id, spot_name, lat, lng) WHERE ((lat IS NOT NULL) AND (lng IS NOT NULL));


--
-- Name: user_fav_unique_without_coords; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_fav_unique_without_coords ON public.user_favorites USING btree (user_id, spot_name) WHERE ((lat IS NULL) AND (lng IS NULL));


--
-- Name: user_favorites_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_favorites_unique ON public.user_favorites USING btree (user_id, spot_name);


--
-- Name: users_verify_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_verify_hash_idx ON public.users USING btree (verify_token_hash);


--
-- Name: users_verify_token_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_verify_token_hash_idx ON public.users USING btree (verify_token_hash);


--
-- Name: ux_follows_pair; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_follows_pair ON public.follows USING btree (follower_id, followee_id);


--
-- Name: ratings ratings_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ratings_set_updated_at BEFORE UPDATE ON public.ratings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: ratings trg_ratings_updated; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_ratings_updated BEFORE UPDATE ON public.ratings FOR EACH ROW EXECUTE FUNCTION public.ratings_set_updated_at();


--
-- Name: blocked_users blocked_users_blocked_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_blocked_user_id_fkey FOREIGN KEY (blocked_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: blocked_users blocked_users_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: comments comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: comments comments_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id) ON DELETE CASCADE;


--
-- Name: favorite_spots favorite_spots_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.favorite_spots
    ADD CONSTRAINT favorite_spots_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: follows follows_followed_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_followed_id_fkey FOREIGN KEY (followee_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: follows follows_follower_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: likes likes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: likes likes_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.videos(id) ON DELETE CASCADE;


--
-- Name: market_listings market_listings_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: market_listings market_listings_seller_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_listings
    ADD CONSTRAINT market_listings_seller_user_id_fkey FOREIGN KEY (seller_user_id) REFERENCES public.users(id);


--
-- Name: market_ratings market_ratings_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_ratings
    ADD CONSTRAINT market_ratings_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.market_listings(id) ON DELETE CASCADE;


--
-- Name: market_saved market_saved_listing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_saved
    ADD CONSTRAINT market_saved_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES public.market_listings(id) ON DELETE CASCADE;


--
-- Name: market_saved market_saved_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_saved
    ADD CONSTRAINT market_saved_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media media_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: messages messages_receiver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_receiver_id_fkey FOREIGN KEY (receiver_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: messages messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: ratings ratings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ratings
    ADD CONSTRAINT ratings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: shop_claims shop_claims_decided_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_claims
    ADD CONSTRAINT shop_claims_decided_by_user_id_fkey FOREIGN KEY (decided_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: shop_claims shop_claims_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_claims
    ADD CONSTRAINT shop_claims_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: shop_claims shop_claims_shop_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_claims
    ADD CONSTRAINT shop_claims_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES public.shops(id) ON DELETE CASCADE;


--
-- Name: shop_clicks shop_clicks_shop_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_clicks
    ADD CONSTRAINT shop_clicks_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES public.shops(id) ON DELETE CASCADE;


--
-- Name: shop_clicks shop_clicks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shop_clicks
    ADD CONSTRAINT shop_clicks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: shops shops_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shops
    ADD CONSTRAINT shops_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id);


--
-- Name: spot_alerts spot_alerts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.spot_alerts
    ADD CONSTRAINT spot_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: surfers surfers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.surfers
    ADD CONSTRAINT surfers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_favorites user_favorites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_favorites
    ADD CONSTRAINT user_favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: user_settings user_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: videos videos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.videos
    ADD CONSTRAINT videos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- PostgreSQL database dump complete
--

