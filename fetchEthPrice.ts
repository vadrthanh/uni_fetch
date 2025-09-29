import { ChainId, Fetcher, Route, Token, TokenAmount, WETH, Pair } from '@uniswap/sdk';
import { JsonRpcProvider } from '@ethersproject/providers';
import { Contract } from '@ethersproject/contracts';

const MAINNET_RPC_URL = process.env.MAINNET_RPC_URL || 'https://eth.llamarpc.com';

if (!MAINNET_RPC_URL) {
  throw Error('Please set MAINNET_RPC_URL to a valid Ethereum mainnet RPC endpoint (e.g. Infura, Alchemy).');
}

const chainId = ChainId.MAINNET;

const wrappedEth = WETH[chainId];
const USDC = new Token(
  chainId,
  '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  6,
  'USDC',
  'USD Coin'
);

function formatTokenAmount(amount: TokenAmount, significantDigits = 6): string {
  return amount.toSignificant(significantDigits);
}

function describeToken(token: Token): string {
  return `${token.symbol ?? 'Unknown'} (${token.address})`;
}

async function fetchPairFromAddress(pairAddress: string, provider: JsonRpcProvider): Promise<Pair> {
  const PAIR_ABI = [
    'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
  ];
  const ERC20_ABI = [
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)',
    'function name() view returns (string)',
  ];

  const pairContract = new Contract(pairAddress, PAIR_ABI, provider);
  const token0Address: string = await pairContract.token0();
  const token1Address: string = await pairContract.token1();
  const reserves = await pairContract.getReserves(); // [reserve0, reserve1, timestamp]
  const reserve0 = reserves[0].toString();
  const reserve1 = reserves[1].toString();

  const token0Contract = new Contract(token0Address, ERC20_ABI, provider);
  const token1Contract = new Contract(token1Address, ERC20_ABI, provider);

  const [decimals0, symbol0, name0] = await Promise.all([
    token0Contract.decimals(),
    token0Contract.symbol(),
    token0Contract.name(),
  ]);
  const [decimals1, symbol1, name1] = await Promise.all([
    token1Contract.decimals(),
    token1Contract.symbol(),
    token1Contract.name(),
  ]);

  const token0 = new Token(chainId, token0Address, decimals0, symbol0, name0);
  const token1 = new Token(chainId, token1Address, decimals1, symbol1, name1);

  const amount0 = new TokenAmount(token0, reserve0);
  const amount1 = new TokenAmount(token1, reserve1);

  return new Pair(amount0, amount1);
}

async function main(): Promise<void> {
  const provider = new JsonRpcProvider(MAINNET_RPC_URL);

  const PAIR_ADDRESS = process.env.PAIR_ADDRESS; // set this to fetch by pool address
  let pair;
  if (PAIR_ADDRESS) {
    console.log(`Fetching pair data from pair address ${PAIR_ADDRESS}...`);
    pair = await fetchPairFromAddress(PAIR_ADDRESS, provider);
  } else {
    console.log('Fetching WETH/USDC pool data from Uniswap V2 via tokens...');
    pair = await Fetcher.fetchPairData(USDC, wrappedEth, provider);
  }

  const token0 = pair.token0;
  const token1 = pair.token1;

  console.log('--- Pool Snapshot ---');
  console.log(`Pair address: ${pair.liquidityToken.address}`);
  console.log('Tokens:');
  console.log(`  token0: ${describeToken(token0)}`);
  console.log(`  token1: ${describeToken(token1)}`);
  console.log('Reserves:');
  console.log(`  ${token0.symbol ?? 'token0'}: ${formatTokenAmount(pair.reserveOf(token0))}`);
  console.log(`  ${token1.symbol ?? 'token1'}: ${formatTokenAmount(pair.reserveOf(token1))}`);
  console.log('--- Derived Prices ---');
  console.log(
    `1 ${token0.symbol ?? 'token0'} ≈ ${pair.priceOf(token0).toSignificant(6)} ${token1.symbol ?? 'token1'}`
  );
  console.log(
    `1 ${token1.symbol ?? 'token1'} ≈ ${pair.priceOf(token1).toSignificant(6)} ${token0.symbol ?? 'token0'}`
  );

  const involvesWeth = token0.equals(wrappedEth) || token1.equals(wrappedEth);
  const involvesUsdc = token0.equals(USDC) || token1.equals(USDC);

  if (involvesWeth && involvesUsdc) {
    const wethToken = token0.equals(wrappedEth) ? token0 : token1;
    const usdcToken = token0.equals(USDC) ? token0 : token1;
    const route = new Route([pair], wethToken, usdcToken);

    const priceInUsdc = route.midPrice.toSignificant(6);
    const priceInEth = route.midPrice.invert().toSignificant(6);

    console.log('--- WETH/USDC Prices ---');
    console.log(`1 ${wethToken.symbol} ≈ ${priceInUsdc} ${usdcToken.symbol}`);
    console.log(`1 ${usdcToken.symbol} ≈ ${priceInEth} ${wethToken.symbol}`);
  }
}

main().catch((error) => {
  console.error('Failed to fetch pool data:', error);
  process.exit(1);
});
