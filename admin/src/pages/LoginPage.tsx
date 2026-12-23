import { type FormEvent, useEffect, useState } from "react";
import {
  Box,
  Button,
  Field,
  Flex,
  Heading,
  IconButton,
  Image,
  Input,
  InputGroup,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  FiActivity,
  FiEye,
  FiEyeOff,
  FiLock,
  FiMail,
  FiRepeat,
  FiTrendingUp,
  FiUsers,
} from "react-icons/fi";
import { api } from "../lib/api";
import { useAuth } from "../lib/authContext";
import {
  acceptLoginNotice,
  publicAuthError,
  safeLoginHref,
  safeReturnPath,
} from "../lib/loginSecurity";
import { BRAND } from "../theme";

const BRAND_NAME = "SUL Bix";
const COPYRIGHT = "© 2026 SUL Solutions. All rights reserved.";
const RECOVERY_INBOX = "it@sulsolutions.biz";
const HERO_HEADLINE = "A unified hub for customer service management and billing";
const HERO_SUBCOPY =
  "Manage subscribers, packages, and buildings; track collections; and keep integrations in sync — all in one place.";

type LoginHeroStats = {
  transactions: string;
  successRate: string;
  returning: string;
  activeCustomers: string;
  returningPayers: string;
  transactionBars: number[];
  customerBars: number[];
};

function formatCount(n: number) {
  return n.toLocaleString("en-KE");
}

function randInt(min: number, max: number) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/** Decorative login figures. They are not live counts. */
function buildShowcaseStats(): LoginHeroStats {
  const transactions = randInt(48620, 428750);
  const customers = randInt(12480, 96840);
  const returning = randInt(Math.round(customers * 0.28), Math.round(customers * 0.67));
  const success = randInt(91, 99);
  return {
    transactions: formatCount(transactions),
    successRate: `${success}%`,
    returning: formatCount(returning),
    activeCustomers: formatCount(customers),
    returningPayers: formatCount(returning),
    transactionBars: Array.from({ length: 12 }, () => randInt(22, 96)),
    customerBars: Array.from({ length: 12 }, () => randInt(18, 94)),
  };
}

const loginInputProps = {
  // 16px on mobile prevents iOS Safari auto-zoom on focus (sm is ~14.5px).
  fontSize: { base: "16px", md: "sm" } as const,
  h: "44px",
  borderRadius: "lg" as const,
  bg: "bg.panel",
  border: "1px solid" as const,
  borderColor: "border",
  boxShadow: "none" as const,
  _placeholder: { color: "fg.subtle" },
  _focusVisible: {
    borderColor: BRAND.cerulean,
    boxShadow: "none",
    outline: "none",
  },
};

const SPARK_TX = "0,22 8,18 16,20 24,12 32,14 40,8 48,10 56,4";
const SPARK_OK = "0,16 10,14 20,15 30,10 40,11 50,6 56,4";
const SPARK_CU = "0,18 8,16 16,17 24,11 32,13 40,7 48,9 56,5";

function HeroBackdrop() {
  return (
    <>
      {/* Depth gradient */}
      <Box
        position="absolute"
        inset={0}
        pointerEvents="none"
        background="
          radial-gradient(ellipse 80% 60% at 90% -10%, rgba(109,207,246,0.35), transparent 55%),
          radial-gradient(ellipse 70% 50% at -10% 90%, rgba(234,238,171,0.22), transparent 50%),
          radial-gradient(ellipse 50% 40% at 50% 50%, rgba(249,164,86,0.12), transparent 60%)
        "
      />
      {/* Fine grid */}
      <Box
        position="absolute"
        inset={0}
        opacity={0.1}
        backgroundImage="linear-gradient(rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.7) 1px, transparent 1px)"
        backgroundSize="28px 28px"
        maskImage="linear-gradient(180deg, white, transparent 90%)"
        pointerEvents="none"
      />
      {/* Soft diagonal sheen */}
      <Box
        position="absolute"
        inset={0}
        pointerEvents="none"
        opacity={0.2}
        background="linear-gradient(125deg, transparent 35%, rgba(255,255,255,0.18) 48%, transparent 62%)"
        css={{
          animation: "login-sheen 7s ease-in-out infinite",
          "@keyframes login-sheen": {
            "0%, 100%": { transform: "translateX(-8%)" },
            "50%": { transform: "translateX(8%)" },
          },
        }}
      />
      <Box
        position="absolute"
        top="-8%"
        right="-6%"
        w={{ base: "200px", md: "300px" }}
        h={{ base: "200px", md: "300px" }}
        borderRadius="2xl"
        bg="rgba(109,207,246,0.22)"
        filter="blur(2px)"
        transform="rotate(18deg)"
        pointerEvents="none"
      />
      <Box
        position="absolute"
        bottom="8%"
        left="-12%"
        w={{ base: "160px", md: "260px" }}
        h={{ base: "160px", md: "260px" }}
        borderRadius="2xl"
        bg="rgba(234,238,171,0.16)"
        filter="blur(1px)"
        transform="rotate(-14deg)"
        pointerEvents="none"
      />
    </>
  );
}

function MiniSparkline({
  points,
  stroke,
  id,
}: {
  points: string;
  stroke: string;
  id: string;
}) {
  const gradId = `spark-${id}`;
  return (
    <Box h="28px" w="full" mt={2} opacity={0.9}>
      <svg viewBox="0 0 56 24" width="100%" height="100%" preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.4" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon fill={`url(#${gradId})`} points={`0,24 ${points} 56,24`} />
        <polyline
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
    </Box>
  );
}

function MiniStatTile({
  label,
  value,
  icon,
  accent,
  top,
  bottom,
  left,
  right,
  delay = 0,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  accent: string;
  top?: string;
  bottom?: string;
  left?: string;
  right?: string;
  delay?: number;
}) {
  return (
    <Box
      position="absolute"
      top={top}
      bottom={bottom}
      left={left}
      right={right}
      zIndex={2}
      borderRadius="xl"
      px={3.5}
      py={3}
      minW="136px"
      bg="rgba(255,255,255,0.14)"
      backdropFilter="blur(16px)"
      border="1px solid"
      borderColor="whiteAlpha.400"
      boxShadow={`0 16px 36px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.35)`}
      overflow="hidden"
      css={{
        animation: `login-tile-float 3.4s ease-in-out infinite`,
        animationDelay: `${delay}s`,
        "@keyframes login-tile-float": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
      }}
    >
      <Box
        position="absolute"
        top={0}
        left={0}
        w="3px"
        h="full"
        bg={accent}
        opacity={0.9}
      />
      <Flex align="center" gap={2} mb={1}>
        <Flex
          boxSize="28px"
          borderRadius="md"
          bg={`${accent}33`}
          color="white"
          align="center"
          justify="center"
          flexShrink={0}
        >
          {icon}
        </Flex>
        <Text fontSize="2xs" fontWeight="semibold" color="whiteAlpha.900" lineHeight="1.2">
          {label}
        </Text>
      </Flex>
      <Text fontSize="lg" fontWeight="bold" color="white" lineHeight="1.1">
        {value}
      </Text>
    </Box>
  );
}

/** Mobile hero tiles — glass cards with sparkline accents */
function StatTileCard({
  label,
  value,
  icon,
  accent,
  sparkPoints,
  delay = 0,
  gridColumn,
  wide = false,
  compact = false,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  accent: string;
  sparkPoints: string;
  delay?: number;
  gridColumn?: string;
  wide?: boolean;
  compact?: boolean;
}) {
  return (
    <Box
      position="relative"
      borderRadius="xl"
      px={compact ? 2.5 : 3.5}
      py={compact ? 2 : 3}
      gridColumn={gridColumn}
      overflow="hidden"
      bg="rgba(255,255,255,0.12)"
      backdropFilter="blur(18px)"
      border="1px solid"
      borderColor="whiteAlpha.350"
      boxShadow="0 14px 32px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.28)"
      css={
        compact
          ? undefined
          : {
              "@media (min-width: 48em) and (prefers-reduced-motion: no-preference)": {
                animation: `login-tile-float 3.6s ease-in-out infinite`,
                animationDelay: `${delay}s`,
              },
              "@keyframes login-tile-float": {
                "0%, 100%": { transform: "translateY(0)" },
                "50%": { transform: "translateY(-5px)" },
              },
            }
      }
    >
      <Box
        position="absolute"
        inset={0}
        pointerEvents="none"
        background={`linear-gradient(145deg, ${accent}40 0%, transparent 55%)`}
      />
      <Box
        position="absolute"
        top={0}
        left={0}
        right={0}
        h="2px"
        bg={`linear-gradient(90deg, ${accent}, transparent)`}
        opacity={0.9}
      />

      <Flex align="flex-start" justify="space-between" gap={2} position="relative">
        <Box flex="1" minW={0}>
          <Flex align="center" gap={compact ? 1.5 : 2.5} mb={compact ? 1 : 2}>
            <Flex
              boxSize={compact ? "26px" : "34px"}
              borderRadius="md"
              bg="rgba(255,255,255,0.18)"
              color="white"
              align="center"
              justify="center"
              flexShrink={0}
              border="1px solid"
              borderColor="whiteAlpha.300"
            >
              {icon}
            </Flex>
            <Text
              fontSize={compact ? "2xs" : "xs"}
              fontWeight="semibold"
              color="whiteAlpha.900"
              letterSpacing="0.02em"
              lineHeight="1.2"
            >
              {label}
            </Text>
          </Flex>
          <Text
            fontSize={compact ? "lg" : wide ? "3xl" : "2xl"}
            fontWeight="bold"
            color="white"
            lineHeight="1"
            letterSpacing="-0.02em"
          >
            {value}
          </Text>
        </Box>
        {!compact && wide ? (
          <Box className="login-spark" w="42%" maxW="140px" alignSelf="flex-end" pb={0.5}>
            <MiniSparkline id={`${label}-w`.replace(/\s+/g, "-")} points={sparkPoints} stroke={accent} />
          </Box>
        ) : null}
      </Flex>
      {!compact && !wide ? (
        <Box className="login-spark">
          <MiniSparkline id={label.replace(/\s+/g, "-")} points={sparkPoints} stroke={accent} />
        </Box>
      ) : null}
    </Box>
  );
}

function DesktopChartCard({ bars }: { bars: number[] }) {
  return (
    <Box
      position="absolute"
      top="17%"
      left="8%"
      w="88%"
      maxW="340px"
      borderRadius="2xl"
      px={5}
      py={5}
      bg="rgba(255,255,255,0.12)"
      backdropFilter="blur(18px)"
      border="1px solid"
      borderColor="whiteAlpha.350"
      boxShadow="0 20px 48px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.25)"
      zIndex={1}
      overflow="hidden"
      css={{
        animation: "login-chart-float 3.8s ease-in-out infinite",
        "@keyframes login-chart-float": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-10px)" },
        },
      }}
    >
      <Box
        position="absolute"
        top={0}
        left={0}
        right={0}
        h="2px"
        bg={`linear-gradient(90deg, ${BRAND.paleAzure}, transparent)`}
      />
      <Flex justify="space-between" align="center" mb={3}>
        <Text fontSize="sm" fontWeight="semibold" color="white">
          Activity Overview
        </Text>
        <Flex
          align="center"
          gap={1.5}
          px={2}
          py={0.5}
          borderRadius="md"
          bg="rgba(109,207,246,0.2)"
          border="1px solid"
          borderColor="whiteAlpha.300"
        >
          <Box
            boxSize="6px"
            borderRadius="sm"
            bg={BRAND.paleAzure}
            css={{
              animation: "login-pulse 1.6s ease-in-out infinite",
              "@keyframes login-pulse": {
                "0%, 100%": { opacity: 1 },
                "50%": { opacity: 0.35 },
              },
            }}
          />
          <Text fontSize="2xs" color="white" fontWeight="semibold">
            Live
          </Text>
        </Flex>
      </Flex>
      <Flex align="flex-end" gap={1.5} h="84px" mb={3}>
        {(bars.length ? bars : [24, 32, 28, 40, 34, 44, 36, 48, 42, 52, 46, 40]).map((h, i) => (
          <Box
            key={i}
            flex={1}
            h={`${h}%`}
            borderRadius="sm"
            bg={
              i % 3 === 0
                ? BRAND.paleAzure
                : i % 3 === 1
                  ? BRAND.mindaro
                  : BRAND.sandyBrown
            }
            opacity={bars.length ? 0.9 : 0.35}
            boxShadow={
              bars.length
                ? `0 0 12px ${
                    i % 3 === 0
                      ? "rgba(109,207,246,0.35)"
                      : i % 3 === 1
                        ? "rgba(234,238,171,0.3)"
                        : "rgba(249,164,86,0.3)"
                  }`
                : undefined
            }
          />
        ))}
      </Flex>
      <Box h="36px">
        <svg viewBox="0 0 320 36" width="100%" height="100%" preserveAspectRatio="none">
          <polyline
            fill="none"
            stroke={BRAND.paleAzure}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points="0,28 32,24 64,26 96,18 128,20 160,12 192,14 224,8 256,10 288,6 320,4"
          />
        </svg>
      </Box>
    </Box>
  );
}

function DesktopCustomerCard({
  bars,
  activeCustomers,
  returningPayers,
}: {
  bars: number[];
  activeCustomers: string;
  returningPayers: string;
}) {
  const source = bars.length ? bars : [40, 48, 44, 56, 50, 60, 52, 64, 58, 68, 62, 55];
  const barHeights = source.map((h, i) =>
    Math.max(18, Math.round((h / 100) * (52 + (i % 4) * 8)))
  );

  return (
    <Box
      position="absolute"
      top="46%"
      left="0"
      w="88%"
      maxW="340px"
      borderRadius="2xl"
      px={5}
      py={5}
      bg="rgba(216,238,246,0.88)"
      backdropFilter="blur(12px)"
      border="1px solid"
      borderColor="rgba(255,255,255,0.65)"
      boxShadow="0 20px 48px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.7)"
      zIndex={2}
      overflow="hidden"
      css={{
        animation: "login-customer-float 3.8s ease-in-out infinite",
        animationDelay: "0.75s",
        "@keyframes login-customer-float": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-10px)" },
        },
      }}
    >
      <Box
        position="absolute"
        inset={0}
        pointerEvents="none"
        background={`linear-gradient(145deg, ${BRAND.paleAzure}33 0%, transparent 50%)`}
      />
      <Flex justify="space-between" align="center" mb={3} position="relative">
        <Flex align="center" gap={2}>
          <Flex
            boxSize="32px"
            borderRadius="lg"
            bg="rgba(255,255,255,0.7)"
            color={BRAND.cerulean}
            align="center"
            justify="center"
          >
            <FiUsers size={18} />
          </Flex>
          <Text fontSize="sm" fontWeight="semibold" color="#12596d">
            Customer Base
          </Text>
        </Flex>
      </Flex>
      <Flex align="flex-end" gap={1.5} h="84px" mb={3} position="relative">
        {barHeights.map((h, i) => (
          <Box
            key={i}
            flex={1}
            h={`${h}%`}
            borderRadius="sm"
            bg={i % 2 === 0 ? BRAND.cerulean : "#3ba8c4"}
            opacity={0.88}
          />
        ))}
      </Flex>
      <Flex align="center" justify="space-between" position="relative">
        <Text fontSize="4xl" fontWeight="bold" color={BRAND.cerulean} lineHeight="1">
          {activeCustomers}
        </Text>
        <Text fontSize="xs" color="#12596d" opacity={0.75} textAlign="right" maxW="120px">
          {returningPayers} returning payers
        </Text>
      </Flex>
    </Box>
  );
}

function TextWithLink({ text, url }: { text: string; url: string }) {
  const href = url ? safeLoginHref(url) : null;
  if (!href || !text.includes(url)) return <>{text}</>;
  const start = text.indexOf(url);
  return (
    <>
      {text.slice(0, start)}
      <a
        href={href}
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        style={{ color: "inherit", fontWeight: 600, textDecoration: "underline" }}
      >
        {url}
      </a>
      {text.slice(start + url.length)}
    </>
  );
}

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const sessionExpired =
    (location.state as { reason?: string } | null)?.reason === "session_expired";
  const redirectTo = safeReturnPath(
    (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)
      ?.from
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<"login" | "recover">("login");
  const [recoverSent, setRecoverSent] = useState(false);
  const [heroStats] = useState<LoginHeroStats>(() => buildShowcaseStats());
  const [loginNotice, setLoginNotice] = useState("");
  const [productionLoginUrl, setProductionLoginUrl] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("recover") === "1") {
      setMode("recover");
    }
  }, [location.search]);

  useEffect(() => {
    let cancelled = false;
    api
      .loginNotice()
      .then((notice) => {
        if (cancelled || !notice.restricted) return;
        const safe = acceptLoginNotice(notice.message || "", notice.appUrl || "");
        if (!safe) return;
        setLoginNotice(safe.message);
        setProductionLoginUrl(safe.appUrl);
      })
      .catch(() => {
        /* login still works if the notice cannot be loaded */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loading && user) {
    return <Navigate to={redirectTo} replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const attemptPassword = password;
    try {
      await login(email.trim(), attemptPassword);
      setPassword("");
    } catch (err) {
      setError(publicAuthError(err, attemptPassword, "Login failed"));
    } finally {
      setSubmitting(false);
    }
  }

  function openRecovery() {
    setError("");
    setRecoverSent(false);
    setMode("recover");
  }

  function backToLogin() {
    setError("");
    setRecoverSent(false);
    setMode("login");
    if (new URLSearchParams(location.search).get("recover") === "1") {
      navigate("/login", { replace: true });
    }
  }

  async function handleRecoverSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await api.recoverAccount(email.trim());
      setRecoverSent(true);
    } catch (err) {
      setError(publicAuthError(err, "", "Unable to send a reset email"));
    } finally {
      setSubmitting(false);
    }
  }

  const noticeAlreadyShowsError =
    Boolean(loginNotice) && Boolean(productionLoginUrl) && error.includes(productionLoginUrl);

  const statusBanner = (
    <>
      {loginNotice && mode === "login" ? (
        <Box bg="red.50" color="red.700" px={3} py={2.5} borderRadius="lg" fontSize="sm">
          <TextWithLink text={loginNotice} url={productionLoginUrl} />
        </Box>
      ) : null}
      {sessionExpired && mode === "login" ? (
        <Box bg="orange.50" color="orange.800" px={3} py={2.5} borderRadius="lg" fontSize="sm">
          Your session has expired. Please sign in again.
        </Box>
      ) : null}
      {error && !noticeAlreadyShowsError ? (
        <Box bg="red.50" color="red.700" px={3} py={2.5} borderRadius="lg" fontSize="sm">
          <TextWithLink text={error} url={productionLoginUrl} />
        </Box>
      ) : null}
    </>
  );

  const loginForm = (
    <form method="post" data-no-draft="" onSubmit={handleSubmit} style={{ width: "100%" }}>
      <Stack gap={{ base: 5, md: 4 }}>
        {statusBanner}

        <Field.Root required>
          <Field.Label
            display={{ base: "none", md: "block" }}
            fontWeight="medium"
            color="fg"
            fontSize="sm"
            mb={1}
          >
            Email address <Field.RequiredIndicator />
          </Field.Label>
          <InputGroup startElement={<FiMail color="gray" size={16} />}>
            <Input
              name="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="email"
              maxLength={254}
              placeholder="Enter email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              {...loginInputProps}
            />
          </InputGroup>
        </Field.Root>

        <Field.Root required>
          <Field.Label
            display={{ base: "none", md: "block" }}
            fontWeight="medium"
            color="fg"
            fontSize="sm"
            mb={1}
          >
            Password <Field.RequiredIndicator />
          </Field.Label>
          <InputGroup
            startElement={<FiLock color="gray" size={16} />}
            endElement={
              <IconButton
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                variant="ghost"
                size="xs"
                color="fg.muted"
                _hover={{ color: "fg", bg: "transparent" }}
                onClick={() => setShowPassword((v) => !v)}
                tabIndex={-1}
              >
                {showPassword ? <FiEyeOff size={16} /> : <FiEye size={16} />}
              </IconButton>
            }
          >
            <Input
              name="password"
              data-no-draft=""
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={128}
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              {...loginInputProps}
            />
          </InputGroup>
        </Field.Root>

        <Button
          type="submit"
          w="full"
          bg={BRAND.cerulean}
          color="white"
          _hover={{ bg: "brand.700" }}
          size="md"
          h="44px"
          borderRadius="lg"
          fontWeight="semibold"
          fontSize="sm"
          loading={submitting}
          mt={{ base: 1, md: 1 }}
        >
          Sign in
        </Button>

        <Button
          type="button"
          variant="ghost"
          w="full"
          h="auto"
          py={1}
          color={BRAND.cerulean}
          fontWeight="medium"
          fontSize="sm"
          _hover={{ bg: "transparent", textDecoration: "underline" }}
          onClick={openRecovery}
        >
          Can't access your account?
        </Button>
      </Stack>
    </form>
  );

  const recoverForm = recoverSent ? (
    <Stack gap={4} w="full">
      <Box bg="green.50" color="green.800" px={3} py={2.5} borderRadius="lg" fontSize="sm">
        If an account exists for that email, we sent a password reset link. Check your inbox
        (and spam). The link expires in 60 minutes.
      </Box>
      <Text fontSize="xs" color="fg.muted" textAlign="center">
        Didn't get an email? Contact Super Admin at {RECOVERY_INBOX}.
      </Text>
      <Button
        type="button"
        w="full"
        bg={BRAND.cerulean}
        color="white"
        _hover={{ bg: "brand.700" }}
        size="md"
        h="44px"
        borderRadius="lg"
        fontWeight="semibold"
        fontSize="sm"
        onClick={backToLogin}
      >
        Back to sign in
      </Button>
    </Stack>
  ) : (
    <form method="post" data-no-draft="" onSubmit={handleRecoverSubmit} style={{ width: "100%" }}>
      <Stack gap={{ base: 5, md: 4 }}>
        {statusBanner}
        <Text fontSize="sm" color="fg.muted" lineHeight="1.55">
          Enter the email on your staff account. If it matches an active account, we&apos;ll send
          a reset link — including for administrator accounts.
        </Text>

        <Field.Root required>
          <Field.Label
            display={{ base: "none", md: "block" }}
            fontWeight="medium"
            color="fg"
            fontSize="sm"
            mb={1}
          >
            Email address <Field.RequiredIndicator />
          </Field.Label>
          <InputGroup startElement={<FiMail color="gray" size={16} />}>
            <Input
              name="email"
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="email"
              maxLength={254}
              placeholder="Enter email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              {...loginInputProps}
            />
          </InputGroup>
        </Field.Root>

        <Button
          type="submit"
          w="full"
          bg={BRAND.cerulean}
          color="white"
          _hover={{ bg: "brand.700" }}
          size="md"
          h="44px"
          borderRadius="lg"
          fontWeight="semibold"
          fontSize="sm"
          loading={submitting}
        >
          Send reset link
        </Button>

        <Button
          type="button"
          variant="ghost"
          w="full"
          h="auto"
          py={1}
          color={BRAND.cerulean}
          fontWeight="medium"
          fontSize="sm"
          _hover={{ bg: "transparent", textDecoration: "underline" }}
          onClick={backToLogin}
        >
          Back to sign in
        </Button>
      </Stack>
    </form>
  );

  const authPanel = mode === "recover" ? recoverForm : loginForm;
  const panelTitle = mode === "recover" ? "Forgot password" : "Welcome back";

  return (
    <Flex
      h={{ base: "100%", md: "auto" }}
      minH={{ base: "100%", md: "100dvh" }}
      maxH={{ base: "100%", md: "none" }}
      direction={{ base: "column", md: "row" }}
      bg={BRAND.cerulean}
      overflow={{ base: "hidden", md: "visible" }}
    >
      {/* Mobile: compact, scrollable layout that fits short viewports */}
      <Flex
        display={{ base: "flex", md: "none" }}
        flex="1"
        direction="column"
        h="100%"
        maxH="100%"
        position="relative"
        overflowX="hidden"
        overflowY="auto"
        className="login-mobile"
        css={{
          WebkitOverflowScrolling: "touch",
          overscrollBehaviorY: "contain",
          "@media (max-height: 760px)": {
            "& .login-hero": {
              paddingTop: "max(1rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))",
              paddingBottom: "0.75rem",
            },
            "& .login-hero-brand": {
              marginBottom: "0.75rem",
            },
            "& .login-hero-title": {
              marginBottom: "0.75rem",
              fontSize: "16px",
            },
            "& .login-stats": {
              gap: "0.5rem",
            },
            "& .login-spark": {
              display: "none",
            },
            "& .login-sheet": {
              paddingTop: "0.65rem",
              marginTop: "0.25rem",
            },
            "& .login-sheet-form": {
              marginTop: "0.75rem",
            },
            "& .login-sheet-form form > div": {
              gap: "0.75rem",
            },
            "& .login-copyright": {
              marginTop: "0.5rem",
            },
          },
        }}
      >
        <HeroBackdrop />

        <Box
          className="login-hero"
          position="relative"
          zIndex={1}
          flexShrink={0}
          px={4}
          pt="max(2.5rem, calc(env(safe-area-inset-top, 0px) + 1.5rem))"
          pb={6}
        >
          <Flex className="login-hero-brand" align="center" gap={3} mb={6}>
            <Flex
              boxSize="48px"
              borderRadius="xl"
              bg="bg.panel"
              align="center"
              justify="center"
              flexShrink={0}
              overflow="hidden"
              p={1.5}
              boxShadow="0 6px 16px rgba(0,0,0,0.16)"
            >
              <Image
                src="/admin/logo.png"
                alt={BRAND_NAME}
                w="100%"
                h="100%"
                objectFit="contain"
                objectPosition="center"
              />
            </Flex>
            <Box minW={0}>
              <Text
                fontWeight="bold"
                color="white"
                fontSize="xl"
                letterSpacing="-0.01em"
                lineHeight="1.2"
              >
                {BRAND_NAME}
              </Text>
            </Box>
          </Flex>

          <Heading
            className="login-hero-title"
            color="white"
            fontSize="18.5px"
            lineHeight="1.4"
            letterSpacing="-0.02em"
            maxW="19rem"
            mb={6}
            fontWeight="semibold"
          >
            {HERO_HEADLINE}
          </Heading>

          <Box className="login-stats" display="grid" gridTemplateColumns="1fr 1fr" gap={3.5} w="full">
            <StatTileCard
              label="Transactions"
              value={heroStats.transactions}
              icon={<FiActivity size={15} />}
              accent={BRAND.paleAzure}
              sparkPoints={SPARK_TX}
              delay={0}
            />
            <StatTileCard
              label="Success"
              value={heroStats.successRate}
              icon={<FiTrendingUp size={15} />}
              accent={BRAND.mindaro}
              sparkPoints={SPARK_OK}
              delay={0.2}
            />
            <StatTileCard
              label="Customers"
              value={heroStats.activeCustomers}
              icon={<FiUsers size={15} />}
              accent={BRAND.sandyBrown}
              sparkPoints={SPARK_CU}
              delay={0.4}
              gridColumn="1 / -1"
              wide
            />
          </Box>
        </Box>

        <Flex
          className="login-sheet"
          position="relative"
          zIndex={2}
          direction="column"
          flex="1"
          flexShrink={0}
          mt={2}
          bg="bg.panel"
          borderTopRadius="2xl"
          px={5}
          pt={3.5}
          pb="max(1rem, env(safe-area-inset-bottom, 0px))"
          boxShadow="0 -10px 32px rgba(0,0,0,0.14)"
        >
          <Flex justify="center" mb={3} flexShrink={0}>
            <Box w="32px" h="3px" borderRadius="md" bg="gray.200" />
          </Flex>

          <Heading
            fontSize="lg"
            fontWeight="bold"
            color="fg"
            letterSpacing="-0.02em"
            mb={1}
            flexShrink={0}
          >
            {panelTitle}
          </Heading>

          <Box className="login-sheet-form" flexShrink={0} mt={5}>{authPanel}</Box>

          <Text className="login-copyright" mt={4} mb={1} fontSize="2xs" color="fg.subtle" textAlign="center" flexShrink={0}>
            {COPYRIGHT}
          </Text>
        </Flex>
      </Flex>

      {/* Desktop: equal split — tiles | login */}
      <Flex
        display={{ base: "none", md: "flex" }}
        flex="1"
        direction="column"
        justify="space-between"
        bg={BRAND.cerulean}
        px={{ md: 10, lg: 14 }}
        py={{ md: 10, lg: 12 }}
        minH="100dvh"
        position="relative"
        overflow="hidden"
      >
        <HeroBackdrop />

        <Flex align="center" gap={4} zIndex={1}>
          <Flex
            boxSize="68px"
            borderRadius="xl"
            bg="bg.panel"
            align="center"
            justify="center"
            flexShrink={0}
            overflow="hidden"
            p={2}
            boxShadow="0 10px 24px rgba(0,0,0,0.2)"
          >
            <Image
              src="/admin/logo.png"
              alt={BRAND_NAME}
              w="100%"
              h="100%"
              objectFit="contain"
              objectPosition="center"
            />
          </Flex>
          <Box>
            <Text fontWeight="bold" color="white" fontSize="3xl" letterSpacing="-0.01em" lineHeight="1.15">
              {BRAND_NAME}
            </Text>
          </Box>
        </Flex>

        <Box
          position="relative"
          flex="1"
          w="full"
          maxW="460px"
          alignSelf="flex-start"
          minH="400px"
          my={6}
          zIndex={1}
        >
          <DesktopChartCard bars={heroStats.transactionBars} />
          <DesktopCustomerCard
            bars={heroStats.customerBars}
            activeCustomers={heroStats.activeCustomers}
            returningPayers={heroStats.returningPayers}
          />
          <MiniStatTile
            label="Transactions"
            value={heroStats.transactions}
            icon={<FiActivity size={16} />}
            accent={BRAND.paleAzure}
            top="2%"
            left="0"
            delay={0}
          />
          <MiniStatTile
            label="Success Rate"
            value={heroStats.successRate}
            icon={<FiTrendingUp size={16} />}
            accent={BRAND.mindaro}
            top="4%"
            right="0"
            delay={0.5}
          />
          <MiniStatTile
            label="Returning"
            value={heroStats.returning}
            icon={<FiRepeat size={16} />}
            accent={BRAND.sandyBrown}
            top="56%"
            right="0"
            delay={1}
          />
        </Box>

        <Box zIndex={1}>
          <Heading size="xl" color="white" lineHeight="1.45" maxW="md">
            {HERO_HEADLINE}
          </Heading>
          <Text mt={3} color="whiteAlpha.800" maxW="md" fontSize="sm" lineHeight="1.65">
            {HERO_SUBCOPY}
          </Text>
        </Box>
      </Flex>

      {/* Desktop: classic white welcome form — hero/tiles unchanged */}
      <Flex
        display={{ base: "none", md: "flex" }}
        flex="1"
        align="center"
        justify="center"
        bg="bg.panel"
        px={{ md: 10, lg: 14 }}
        py={10}
        minH="100dvh"
      >
        <Box w="full" maxW="400px">
          <Heading
            fontSize="2xl"
            fontWeight="bold"
            color="fg"
            letterSpacing="-0.02em"
            mb={1.5}
          >
            {panelTitle}
          </Heading>
          <Box mt={7}>{authPanel}</Box>
          <Text mt={8} fontSize="xs" color="fg.subtle" textAlign="center">
            {COPYRIGHT}
          </Text>
        </Box>
      </Flex>
    </Flex>
  );
}
