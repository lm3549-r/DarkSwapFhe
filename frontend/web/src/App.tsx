import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { getContractReadOnly, getContractWithSigner } from "./components/useContract";
import "./App.css";
import { useAccount } from 'wagmi';
import { useFhevm, useEncrypt, useDecrypt } from '../fhevm-src';

interface TradeData {
  id: string;
  pair: string;
  amount: number;
  timestamp: number;
  creator: string;
  isVerified: boolean;
  decryptedValue?: number;
  publicValue1: number;
  publicValue2: number;
  description: string;
  name: string;
}

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [loading, setLoading] = useState(true);
  const [trades, setTrades] = useState<TradeData[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useState<{ visible: boolean; type: "pending" | "success" | "error"; message: string; }>({ 
    visible: false, 
    type: "pending", 
    message: "" 
  });
  const [newTrade, setNewTrade] = useState({ pair: "ETH/USDC", amount: "" });
  const [selectedTrade, setSelectedTrade] = useState<TradeData | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [stats, setStats] = useState({ total: 0, encrypted: 0, volume: 0 });
  const [notifications, setNotifications] = useState<string[]>(["System initialized", "FHE module active"]);
  const [chartData, setChartData] = useState<number[]>([0,0,0,0,0]);

  const { status: fheStatus, initialize, isInitialized } = useFhevm();
  const { encrypt, isEncrypting} = useEncrypt();
  const { verifyDecryption, isDecrypting: fheIsDecrypting } = useDecrypt();

  useEffect(() => {
    const init = async () => {
      if (!isConnected) return;
      if (!isInitialized) {
        try {
          await initialize();
        } catch (error) {
          console.error(error);
        }
      }
    };
    init();
  }, [isConnected, isInitialized, initialize]);

  useEffect(() => {
    loadTrades();
  }, [isConnected]);

  const loadTrades = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const ids = await contract.getAllBusinessIds();
      const tradesList: TradeData[] = [];
      let encryptedCount = 0;
      let totalVolume = 0;
      
      for (const id of ids) {
        try {
          const data = await contract.getBusinessData(id);
          const trade: TradeData = {
            id,
            pair: data.name,
            amount: Number(data.decryptedValue) || 0,
            timestamp: Number(data.timestamp),
            creator: data.creator,
            isVerified: data.isVerified,
            decryptedValue: Number(data.decryptedValue) || 0,
            publicValue1: Number(data.publicValue1) || 0,
            publicValue2: Number(data.publicValue2) || 0,
            description: data.description,
            name: data.name
          };
          tradesList.push(trade);
          if (!data.isVerified) encryptedCount++;
          totalVolume += Number(data.publicValue1) || 0;
        } catch (e) {
          console.error(e);
        }
      }
      
      setTrades(tradesList);
      setStats({ total: tradesList.length, encrypted: encryptedCount, volume: totalVolume });
      setChartData(tradesList.slice(-5).map(t => t.publicValue1));
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!isConnected || !address) {
      showStatus("error", "Connect wallet first");
      return;
    }
    
    if (!isInitialized) {
      showStatus("error", "FHEVM initializing");
      return;
    }
    
    setCreating(true);
    showStatus("pending", "Encrypting trade intent...");
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("No contract");
      
      const amount = parseInt(newTrade.amount) || 0;
      const businessId = `trade-${Date.now()}`;
      const encryptedResult = await encrypt(await contract.getAddress(), address, amount);
      
      await contract.createBusinessData(
        businessId,
        newTrade.pair,
        encryptedResult.encryptedData,
        encryptedResult.proof,
        amount + 1000,
        0,
        "DarkSwap trade intent"
      );
      
      showStatus("success", "Trade intent encrypted and submitted");
      addHistory("Created trade intent", newTrade.pair, amount);
      addNotification("New encrypted trade submitted");
      setShowCreate(false);
      setNewTrade({ pair: "ETH/USDC", amount: "" });
      loadTrades();
    } catch (e: any) {
      showStatus("error", e.message || "Creation failed");
    } finally {
      setCreating(false);
    }
  };

  const handleDecrypt = async (trade: TradeData) => {
    if (!isConnected || !address) {
      showStatus("error", "Connect wallet first");
      return;
    }
    
    if (!isInitialized) {
      showStatus("error", "FHEVM initializing");
      return;
    }
    
    try {
      const contractRead = await getContractReadOnly();
      const contractWrite = await getContractWithSigner();
      if (!contractRead || !contractWrite) return;
      
      if (trade.isVerified) {
        showStatus("success", "Already verified on-chain");
        return;
      }
      
      showStatus("pending", "Decrypting with FHE...");
      const encrypted = await contractRead.getEncryptedValue(trade.id);
      
      const result = await verifyDecryption(
        [encrypted],
        await contractWrite.getAddress(),
        (abiEncodedClearValues: string, decryptionProof: string) => 
          contractWrite.verifyDecryption(trade.id, abiEncodedClearValues, decryptionProof)
      );
      
      addHistory("Decrypted trade", trade.pair, result.decryptionResult.clearValues[encrypted]);
      addNotification("Trade decryption verified on-chain");
      showStatus("success", "Decryption verified");
      loadTrades();
    } catch (e: any) {
      showStatus("error", e.message || "Decryption failed");
    }
  };

  const handleCheckAvailability = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      const available = await contract.isAvailable();
      if (available) {
        showStatus("success", "System available");
        addHistory("Checked availability", "", 0);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const showStatus = (type: "pending" | "success" | "error", message: string) => {
    setStatus({ visible: true, type, message });
    setTimeout(() => setStatus({ visible: false, type: "pending", message: "" }), 3000);
  };

  const addHistory = (action: string, pair: string, amount: number) => {
    setHistory(prev => [{
      action,
      pair,
      amount,
      timestamp: Date.now()
    }, ...prev.slice(0, 9)]);
  };

  const addNotification = (msg: string) => {
    setNotifications(prev => [msg, ...prev.slice(0, 4)]);
  };

  if (loading) return (
    <div className="loading">
      <div className="gear"></div>
      <div>Initializing Dark Pool...</div>
    </div>
  );

  return (
    <div className="app">
      <header className="header">
        <div className="logo">
          <div className="logo-icon">⚙️</div>
          <h1>DarkSwap<span className="fhe">FHE</span></h1>
        </div>
        <div className="wallet">
          <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false} />
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar left">
          <div className="panel">
            <h3>📈 Statistics</h3>
            <div className="stat-item">
              <div className="stat-label">Total Trades</div>
              <div className="stat-value">{stats.total}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Encrypted</div>
              <div className="stat-value">{stats.encrypted}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Volume</div>
              <div className="stat-value">{stats.volume}</div>
            </div>
          </div>

          <div className="panel">
            <h3>📊 Chart</h3>
            <div className="chart">
              {chartData.map((value, i) => (
                <div key={i} className="bar" style={{ height: `${value / 100}px` }}></div>
              ))}
            </div>
          </div>

          <div className="panel">
            <h3>⏱️ History</h3>
            <div className="history-list">
              {history.map((item, i) => (
                <div key={i} className="history-item">
                  <div>{item.action}</div>
                  <div>{item.pair} {item.amount}</div>
                </div>
              ))}
            </div>
          </div>
        </aside>

        <main className="main">
          <div className="dashboard">
            <div className="panel main-panel">
              <div className="panel-header">
                <h2>MEV-Proof Dark Pool</h2>
                <div className="actions">
                  <button onClick={handleCheckAvailability} className="btn">Check System</button>
                  <button onClick={() => setShowCreate(true)} className="btn primary">New Intent</button>
                </div>
              </div>

              <div className="trade-flow">
                <div className="flow-step">
                  <div className="step-number">1</div>
                  <div className="step-content">
                    <h4>Encrypt Intent</h4>
                    <p>Submit encrypted trade with FHE</p>
                  </div>
                </div>
                <div className="flow-arrow">→</div>
                <div className="flow-step">
                  <div className="step-number">2</div>
                  <div className="step-content">
                    <h4>Batch Match</h4>
                    <p>FHE order matching</p>
                  </div>
                </div>
                <div className="flow-arrow">→</div>
                <div className="flow-step">
                  <div className="step-number">3</div>
                  <div className="step-content">
                    <h4>Privacy Pool</h4>
                    <p>Liquidity aggregation</p>
                  </div>
                </div>
                <div className="flow-arrow">→</div>
                <div className="flow-step">
                  <div className="step-number">4</div>
                  <div className="step-content">
                    <h4>Settle</h4>
                    <p>Delayed settlement</p>
                  </div>
                </div>
              </div>

              <div className="trades-list">
                <h3>Encrypted Trades</h3>
                {trades.length === 0 ? (
                  <div className="empty">No encrypted trades</div>
                ) : (
                  trades.map(trade => (
                    <div key={trade.id} className="trade-item" onClick={() => setSelectedTrade(trade)}>
                      <div className="trade-pair">{trade.pair}</div>
                      <div className="trade-amount">
                        {trade.isVerified ? trade.decryptedValue : "🔒 Encrypted"}
                      </div>
                      <div className="trade-status">
                        {trade.isVerified ? "✅ Verified" : "🔐 Encrypted"}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </main>

        <aside className="sidebar right">
          <div className="panel">
            <h3>📢 Notifications</h3>
            <div className="notifications">
              {notifications.map((msg, i) => (
                <div key={i} className="notification">{msg}</div>
              ))}
            </div>
          </div>

          <div className="panel">
            <h3>🔍 Trade Details</h3>
            {selectedTrade ? (
              <div className="trade-detail">
                <div className="detail-row">
                  <span>Pair:</span>
                  <strong>{selectedTrade.pair}</strong>
                </div>
                <div className="detail-row">
                  <span>Amount:</span>
                  <strong>{selectedTrade.isVerified ? selectedTrade.decryptedValue : "Encrypted"}</strong>
                </div>
                <div className="detail-row">
                  <span>Status:</span>
                  <span className={selectedTrade.isVerified ? "verified" : "encrypted"}>
                    {selectedTrade.isVerified ? "Verified" : "Encrypted"}
                  </span>
                </div>
                <button 
                  onClick={() => handleDecrypt(selectedTrade)}
                  className="btn"
                  disabled={selectedTrade.isVerified}
                >
                  {selectedTrade.isVerified ? "Decrypted" : "Decrypt with FHE"}
                </button>
              </div>
            ) : (
              <div className="empty">Select a trade</div>
            )}
          </div>

          <div className="panel">
            <h3>🔐 FHE Process</h3>
            <div className="fhe-process">
              <div className="process-step">
                <div className="step-icon">🔏</div>
                <div>Client encrypts integer</div>
              </div>
              <div className="process-step">
                <div className="step-icon">📦</div>
                <div>Store on-chain</div>
              </div>
              <div className="process-step">
                <div className="step-icon">🔓</div>
                <div>Offline decrypt</div>
              </div>
              <div className="process-step">
                <div className="step-icon">✅</div>
                <div>Verify on-chain</div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {showCreate && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-header">
              <h2>New Encrypted Intent</h2>
              <button onClick={() => setShowCreate(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label>Trading Pair</label>
                <select 
                  value={newTrade.pair} 
                  onChange={e => setNewTrade({...newTrade, pair: e.target.value})}
                >
                  <option>ETH/USDC</option>
                  <option>BTC/USDC</option>
                  <option>SOL/USDC</option>
                </select>
              </div>
              <div className="form-group">
                <label>Amount (Integer only)</label>
                <input 
                  type="number" 
                  value={newTrade.amount} 
                  onChange={e => setNewTrade({...newTrade, amount: e.target.value})}
                  placeholder="Enter amount"
                />
              </div>
              <div className="fhe-note">
                <strong>FHE Encryption</strong>
                <p>Amount will be encrypted with Zama FHE 🔐</p>
              </div>
            </div>
            <div className="modal-footer">
              <button onClick={() => setShowCreate(false)}>Cancel</button>
              <button onClick={handleCreate} disabled={creating || !newTrade.amount}>
                {creating ? "Encrypting..." : "Submit Encrypted"}
              </button>
            </div>
          </div>
        </div>
      )}

      {status.visible && (
        <div className={`toast ${status.type}`}>
          {status.type === "pending" && <div className="spinner"></div>}
          {status.type === "success" && "✓"}
          {status.type === "error" && "✗"}
          {status.message}
        </div>
      )}
    </div>
  );
};

export default App;