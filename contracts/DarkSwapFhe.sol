pragma solidity ^0.8.24;

import { FHE, euint32, externalEuint32 } from "@fhevm/solidity/lib/FHE.sol";
import { ZamaEthereumConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract DarkSwapFhe is ZamaEthereumConfig {
    
    struct SwapData {
        string swapId;                    
        euint32 encryptedAmount;        
        uint256 publicTokenId1;          
        uint256 publicTokenId2;          
        string swapDescription;            
        address creator;               
        uint256 timestamp;             
        uint32 decryptedAmount; 
        bool isVerified; 
    }
    
    mapping(string => SwapData) public swapData;
    string[] public swapIds;
    
    event SwapDataCreated(string indexed swapId, address indexed creator);
    event DecryptionVerified(string indexed swapId, uint32 decryptedAmount);
    
    constructor() ZamaEthereumConfig() {
    }
    
    function createSwapData(
        string calldata swapId,
        string calldata name,
        externalEuint32 encryptedAmount,
        bytes calldata inputProof,
        uint256 publicTokenId1,
        uint256 publicTokenId2,
        string calldata swapDescription
    ) external {
        require(bytes(swapData[swapId].swapId).length == 0, "Swap data already exists");
        
        require(FHE.isInitialized(FHE.fromExternal(encryptedAmount, inputProof)), "Invalid encrypted input");
        
        swapData[swapId] = SwapData({
            swapId: swapId,
            encryptedAmount: FHE.fromExternal(encryptedAmount, inputProof),
            publicTokenId1: publicTokenId1,
            publicTokenId2: publicTokenId2,
            swapDescription: swapDescription,
            creator: msg.sender,
            timestamp: block.timestamp,
            decryptedAmount: 0,
            isVerified: false
        });
        
        FHE.allowThis(swapData[swapId].encryptedAmount);
        FHE.makePubliclyDecryptable(swapData[swapId].encryptedAmount);
        
        swapIds.push(swapId);
        emit SwapDataCreated(swapId, msg.sender);
    }
    
    function verifyDecryption(
        string calldata swapId, 
        bytes memory abiEncodedClearAmount,
        bytes memory decryptionProof
    ) external {
        require(bytes(swapData[swapId].swapId).length > 0, "Swap data does not exist");
        require(!swapData[swapId].isVerified, "Data already verified");
        
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = FHE.toBytes32(swapData[swapId].encryptedAmount);
        
        FHE.checkSignatures(cts, abiEncodedClearAmount, decryptionProof);
        
        uint32 decodedAmount = abi.decode(abiEncodedClearAmount, (uint32));
        
        swapData[swapId].decryptedAmount = decodedAmount;
        swapData[swapId].isVerified = true;
        
        emit DecryptionVerified(swapId, decodedAmount);
    }
    
    function getEncryptedAmount(string calldata swapId) external view returns (euint32) {
        require(bytes(swapData[swapId].swapId).length > 0, "Swap data does not exist");
        return swapData[swapId].encryptedAmount;
    }
    
    function getSwapData(string calldata swapId) external view returns (
        string memory name,
        uint256 publicTokenId1,
        uint256 publicTokenId2,
        string memory swapDescription,
        address creator,
        uint256 timestamp,
        bool isVerified,
        uint32 decryptedAmount
    ) {
        require(bytes(swapData[swapId].swapId).length > 0, "Swap data does not exist");
        SwapData storage data = swapData[swapId];
        
        return (
            data.swapId,
            data.publicTokenId1,
            data.publicTokenId2,
            data.swapDescription,
            data.creator,
            data.timestamp,
            data.isVerified,
            data.decryptedAmount
        );
    }
    
    function getAllSwapIds() external view returns (string[] memory) {
        return swapIds;
    }
    
    function isAvailable() public pure returns (bool) {
        return true;
    }
}