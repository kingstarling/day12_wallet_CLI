#!/usr/bin/env node

const { 
  createWalletClient, 
  createPublicClient, 
  http, 
  parseEther,
  formatEther,
  parseUnits,
  formatUnits
} = require('viem');
const { sepolia } = require('viem/chains');
const { privateKeyToAccount, generatePrivateKey } = require('viem/accounts');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// ERC20 ABI (只需要 balanceOf 和 transfer)
const ERC20_ABI = [
  {
    inputs: [{ name: 'account', type: 'address' }],
    name: 'balanceOf',
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function'
  },
  {
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' }
    ],
    name: 'transfer',
    outputs: [{ name: '', type: 'bool' }],
    stateMutability: 'nonpayable',
    type: 'function'
  },
  {
    inputs: [],
    name: 'decimals',
    outputs: [{ name: '', type: 'uint8' }],
    stateMutability: 'view',
    type: 'function'
  },
  {
    inputs: [],
    name: 'symbol',
    outputs: [{ name: '', type: 'string' }],
    stateMutability: 'view',
    type: 'function'
  }
];

// 配置
const RPC_URL = process.env.RPC_URL || 'https://rpc.sepolia.org';
const TOKEN_ADDRESS = process.env.TOKEN_ADDRESS;
const WALLET_FILE = path.join(__dirname, 'wallet.json');

// 创建客户端
const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(RPC_URL)
});

// 工具函数：保存钱包
function saveWallet(privateKey, address) {
  const walletData = {
    privateKey,
    address,
    network: 'sepolia',
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(WALLET_FILE, JSON.stringify(walletData, null, 2));
  console.log('✅ 钱包已保存到:', WALLET_FILE);
}

// 工具函数：加载钱包
function loadWallet() {
  if (!fs.existsSync(WALLET_FILE)) {
    return null;
  }
  const data = fs.readFileSync(WALLET_FILE, 'utf8');
  return JSON.parse(data);
}

// 1️⃣ 生成私钥
async function generateWallet() {
  console.log('\n🔐 生成新钱包...\n');
  
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  
  console.log('私钥:', privateKey);
  console.log('地址:', account.address);
  
  saveWallet(privateKey, account.address);
  
  console.log('\n⚠️  请妥善保管私钥！');
  console.log('💡 提示：你可以从水龙头获取测试 ETH: https://sepoliafaucet.com/');
  
  return { privateKey, address: account.address };
}

// 2️⃣ 查询余额
async function checkBalance(address) {
  console.log('\n💰 查询余额...\n');
  
  // 查询 ETH 余额
  const ethBalance = await publicClient.getBalance({ address });
  console.log('ETH 余额:', formatEther(ethBalance), 'ETH');
  
  // 查询 ERC20 余额
  if (TOKEN_ADDRESS) {
    try {
      const [tokenBalance, decimals, symbol] = await Promise.all([
        publicClient.readContract({
          address: TOKEN_ADDRESS,
          abi: ERC20_ABI,
          functionName: 'balanceOf',
          args: [address]
        }),
        publicClient.readContract({
          address: TOKEN_ADDRESS,
          abi: ERC20_ABI,
          functionName: 'decimals'
        }),
        publicClient.readContract({
          address: TOKEN_ADDRESS,
          abi: ERC20_ABI,
          functionName: 'symbol'
        })
      ]);
      
      console.log(`${symbol} 余额:`, formatUnits(tokenBalance, decimals), symbol);
    } catch (error) {
      console.log('⚠️  无法查询 ERC20 余额:', error.message);
    }
  }
}

// 3️⃣ & 4️⃣ 构建、签名并发送 ERC20 转账交易
async function transferERC20(privateKey, toAddress, amount) {
  console.log('\n📤 准备 ERC20 转账...\n');
  
  if (!TOKEN_ADDRESS) {
    throw new Error('请在 .env 文件中设置 TOKEN_ADDRESS');
  }
  
  const account = privateKeyToAccount(privateKey);
  
  // 创建钱包客户端
  const walletClient = createWalletClient({
    account,
    chain: sepolia,
    transport: http(RPC_URL)
  });
  
  // 获取 token 信息
  const [decimals, symbol] = await Promise.all([
    publicClient.readContract({
      address: TOKEN_ADDRESS,
      abi: ERC20_ABI,
      functionName: 'decimals'
    }),
    publicClient.readContract({
      address: TOKEN_ADDRESS,
      abi: ERC20_ABI,
      functionName: 'symbol'
    })
  ]);
  
  const amountInWei = parseUnits(amount, decimals);
  
  console.log('发送方:', account.address);
  console.log('接收方:', toAddress);
  console.log('金额:', amount, symbol);
  console.log('Token 地址:', TOKEN_ADDRESS);
  console.log('');
  
  // 获取当前 gas 价格
  const block = await publicClient.getBlock();
  const baseFee = block.baseFeePerGas;
  const maxPriorityFeePerGas = parseUnits('2', 9); // 2 Gwei
  const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;
  
  console.log('⛽ Gas 设置:');
  console.log('  Base Fee:', formatUnits(baseFee, 9), 'Gwei');
  console.log('  Max Priority Fee:', formatUnits(maxPriorityFeePerGas, 9), 'Gwei');
  console.log('  Max Fee:', formatUnits(maxFeePerGas, 9), 'Gwei');
  console.log('');
  
  // 估算 gas
  const gasEstimate = await publicClient.estimateContractGas({
    address: TOKEN_ADDRESS,
    abi: ERC20_ABI,
    functionName: 'transfer',
    args: [toAddress, amountInWei],
    account
  });
  
  console.log('📊 预估 Gas:', gasEstimate.toString());
  console.log('');
  
  // 构建并发送交易（EIP-1559）
  console.log('🔄 发送交易...');
  
  const hash = await walletClient.writeContract({
    address: TOKEN_ADDRESS,
    abi: ERC20_ABI,
    functionName: 'transfer',
    args: [toAddress, amountInWei],
    maxFeePerGas,
    maxPriorityFeePerGas,
    gas: gasEstimate * 120n / 100n // 增加 20% buffer
  });
  
  console.log('✅ 交易已发送!');
  console.log('交易哈希:', hash);
  console.log('浏览器链接:', `https://sepolia.etherscan.io/tx/${hash}`);
  console.log('');
  
  // 等待交易确认
  console.log('⏳ 等待交易确认...');
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  
  console.log('');
  console.log('✅ 交易已确认!');
  console.log('区块号:', receipt.blockNumber.toString());
  console.log('Gas 使用:', receipt.gasUsed.toString());
  console.log('状态:', receipt.status === 'success' ? '成功' : '失败');
  
  return hash;
}

// 主函数
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  
  console.log('');
  console.log('🔷 Viem CLI 钱包');
  console.log('═══════════════════════════════════════');
  
  try {
    switch (command) {
      case 'generate':
        await generateWallet();
        break;
        
      case 'balance':
        const wallet = loadWallet();
        if (!wallet) {
          console.log('❌ 未找到钱包，请先运行: node wallet.js generate');
          return;
        }
        await checkBalance(wallet.address);
        break;
        
      case 'transfer':
        const walletData = loadWallet();
        if (!walletData) {
          console.log('❌ 未找到钱包，请先运行: node wallet.js generate');
          return;
        }
        
        const toAddress = args[1];
        const amount = args[2];
        
        if (!toAddress || !amount) {
          console.log('❌ 用法: node wallet.js transfer <接收地址> <金额>');
          return;
        }
        
        await transferERC20(walletData.privateKey, toAddress, amount);
        break;
        
      case 'info':
        const info = loadWallet();
        if (!info) {
          console.log('❌ 未找到钱包');
          return;
        }
        console.log('\n📋 钱包信息:\n');
        console.log('地址:', info.address);
        console.log('网络:', info.network);
        console.log('创建时间:', info.createdAt);
        break;
        
      default:
        console.log('\n📖 使用说明:\n');
        console.log('  node wallet.js generate              - 生成新钱包');
        console.log('  node wallet.js balance               - 查询余额');
        console.log('  node wallet.js transfer <地址> <金额> - 转账 ERC20');
        console.log('  node wallet.js info                  - 查看钱包信息');
        console.log('');
    }
  } catch (error) {
    console.error('\n❌ 错误:', error.message);
    if (error.cause) {
      console.error('原因:', error.cause);
    }
  }
  
  console.log('');
}

main();
